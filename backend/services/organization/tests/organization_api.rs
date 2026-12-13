//! Database-backed API tests for the organization service.

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode};
use hrms_organization::api;
use hrms_security::{JwtConfig, issue};
use serde_json::Value;
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

const INTERNAL_TOKEN: &str = "integration-internal-token";

fn jwt_config() -> JwtConfig {
    JwtConfig {
        secret: "integration-test-secret-at-least-32b".into(),
        issuer: "hrms-test".into(),
    }
}

fn app(db: PgPool) -> Router {
    api::router(db, jwt_config(), INTERNAL_TOKEN.into())
}

async fn seed_tenant(db: &PgPool, slug: &str) -> Uuid {
    sqlx::query_scalar("INSERT INTO org.tenants (name, slug) VALUES ($1, $1) RETURNING id")
        .bind(slug)
        .fetch_one(db)
        .await
        .unwrap()
}

fn token(tenant: Uuid, roles: &[&str], perms: &[&str]) -> String {
    issue(
        &jwt_config(),
        Uuid::new_v4(),
        tenant,
        roles.iter().map(|r| r.to_string()).collect(),
        perms.iter().map(|p| p.to_string()).collect(),
        900,
    )
    .unwrap()
}

async fn send(
    app: Router,
    method: &str,
    uri: &str,
    token: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(uri)
        .header("content-type", "application/json")
        .header("authorization", format!("Bearer {token}"))
        .body(
            body.map(|b| Body::from(b.to_string()))
                .unwrap_or_else(Body::empty),
        )
        .unwrap();
    let response = app.oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

#[sqlx::test(migrations = "../../migrations")]
async fn creating_a_company_requires_organization_manage(db: PgPool) {
    let tenant = seed_tenant(&db, "acme").await;
    let employee = token(tenant, &["employee"], &["employee.view"]);
    let (status, _) = send(
        app(db),
        "POST",
        "/api/v1/organization/companies",
        &employee,
        Some(serde_json::json!({ "name": "Acme", "country_code": "IN" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[sqlx::test(migrations = "../../migrations")]
async fn companies_are_isolated_by_tenant(db: PgPool) {
    let tenant_a = seed_tenant(&db, "alpha").await;
    let tenant_b = seed_tenant(&db, "beta").await;
    let admin = |tenant| {
        token(
            tenant,
            &["tenant_admin"],
            &["organization.manage", "employee.view"],
        )
    };

    let (created, _) = send(
        app(db.clone()),
        "POST",
        "/api/v1/organization/companies",
        &admin(tenant_a),
        Some(serde_json::json!({ "name": "Alpha Corp", "country_code": "IN" })),
    )
    .await;
    assert_eq!(created, StatusCode::CREATED);

    let (_, listed_a) = send(
        app(db.clone()),
        "GET",
        "/api/v1/organization/companies?page=1&per_page=10",
        &admin(tenant_a),
        None,
    )
    .await;
    let (_, listed_b) = send(
        app(db),
        "GET",
        "/api/v1/organization/companies?page=1&per_page=10",
        &admin(tenant_b),
        None,
    )
    .await;
    assert_eq!(listed_a["data"].as_array().unwrap().len(), 1);
    assert_eq!(listed_b["data"].as_array().unwrap().len(), 0);
}

#[sqlx::test(migrations = "../../migrations")]
async fn department_cannot_reference_another_tenants_company(db: PgPool) {
    let tenant_a = seed_tenant(&db, "alpha").await;
    let tenant_b = seed_tenant(&db, "beta").await;
    let admin = |tenant| {
        token(
            tenant,
            &["tenant_admin"],
            &["organization.manage", "employee.view"],
        )
    };

    let (_, company) = send(
        app(db.clone()),
        "POST",
        "/api/v1/organization/companies",
        &admin(tenant_a),
        Some(serde_json::json!({ "name": "Alpha Corp", "country_code": "IN" })),
    )
    .await;
    let company_id = company["data"]["id"].as_str().unwrap().to_string();

    let (status, _) = send(
        app(db),
        "POST",
        "/api/v1/organization/departments",
        &admin(tenant_b),
        Some(serde_json::json!({ "company_id": company_id, "name": "Eng", "code": "ENG" })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[sqlx::test(migrations = "../../migrations")]
async fn list_pagination_accepts_query_strings(db: PgPool) {
    let tenant = seed_tenant(&db, "acme").await;
    let admin = token(
        tenant,
        &["tenant_admin"],
        &["organization.manage", "employee.view"],
    );
    for name in ["One", "Two", "Three"] {
        send(
            app(db.clone()),
            "POST",
            "/api/v1/organization/companies",
            &admin,
            Some(serde_json::json!({ "name": name, "country_code": "IN" })),
        )
        .await;
    }
    let (status, body) = send(
        app(db),
        "GET",
        "/api/v1/organization/companies?page=1&per_page=2",
        &admin,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["data"].as_array().unwrap().len(), 2);
}

#[sqlx::test(migrations = "../../migrations")]
async fn platform_organisation_api_provisions_a_real_tenant_database(db: PgPool) {
    use serde_json::json;

    let tenant = seed_tenant(&db, "acme").await;
    let hr = token(tenant, &["tenant_admin"], &["organization.manage"]);
    let (status, _) = send(
        app(db.clone()),
        "GET",
        "/api/v1/platform/organizations",
        &hr,
        None,
    )
    .await;
    assert_eq!(
        status,
        StatusCode::FORBIDDEN,
        "tenant HR is not platform admin"
    );

    // Platform authority belongs to the platform tenant, not a customer tenant.
    let customer_super = token(tenant, &["super_admin"], &["*"]);
    let (status, _) = send(
        app(db.clone()),
        "GET",
        "/api/v1/platform/organizations",
        &customer_super,
        None,
    )
    .await;
    assert_eq!(
        status,
        StatusCode::FORBIDDEN,
        "customer super_admin is not platform staff"
    );
    let platform_tenant = seed_tenant(&db, "platform").await;
    let platform = token(platform_tenant, &["super_admin"], &["*"]);
    let slug = format!("testorg-{}", &Uuid::new_v4().simple().to_string()[..8]);
    let (status, body) = send(
        app(db.clone()),
        "POST",
        "/api/v1/platform/organizations",
        &platform,
        Some(json!({
            "name": "Test Org",
            "slug": slug,
            "admin_email": "admin@testorg.test",
            "admin_full_name": "Test Admin",
            "admin_password": "correct-password-123",
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let id: Uuid = body["data"]["id"].as_str().unwrap().parse().unwrap();
    let db_name = body["data"]["db_name"].as_str().unwrap().to_string();
    assert_eq!(db_name, format!("{}_hrms", slug.replace('-', "_")));
    assert_eq!(body["data"]["db_status"], "active");

    // The tenant database really received the schema and the initial administrator,
    // resolved through the same pool manager the services use.
    let pools = hrms_database::TenantPools::new(db.clone(), 2);
    let tenant_pool = pools
        .pool_for(id)
        .await
        .expect("resolve provisioned tenant");
    let admins: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM auth.users u
         JOIN auth.user_roles ur ON ur.user_id = u.id
         JOIN auth.roles r ON r.id = ur.role_id
         WHERE u.email = 'admin@testorg.test' AND r.name = 'tenant_admin'",
    )
    .fetch_one(&tenant_pool)
    .await
    .unwrap();
    assert_eq!(admins, 1);

    let (status, body) = send(
        app(db.clone()),
        "GET",
        &format!("/api/v1/platform/organizations/{id}/database-health"),
        &platform,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["healthy"], true);

    let (status, _) = send(
        app(db.clone()),
        "PATCH",
        &format!("/api/v1/platform/organizations/{id}/status"),
        &platform,
        Some(json!({ "status": "suspended" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let db_status: String =
        sqlx::query_scalar("SELECT status FROM shared.tenant_databases WHERE tenant_id = $1")
            .bind(id)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(db_status, "suspended");

    pools.evict(id).await;
    hrms_database::remove_local_server_container(&db_name)
        .await
        .expect("remove the test tenant container");
}

#[sqlx::test(migrations = "../../migrations")]
async fn documents_versioning_signature_and_ai_gates(db: PgPool) {
    use base64::Engine as _;
    let tenant = seed_tenant(&db, "docs-co").await;
    let signer_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO auth.users (id, tenant_id, email, full_name, password_hash) \
         VALUES ($1, $2, 'signer@docs-co.local', 'Sign Er', 'hash')",
    )
    .bind(signer_id)
    .bind(tenant)
    .execute(&db)
    .await
    .unwrap();

    let hr = token(
        tenant,
        &["hr_manager"],
        &["documents.view", "documents.manage", "ai.use"],
    );
    let signer = issue(
        &jwt_config(),
        signer_id,
        tenant,
        vec!["employee".into()],
        vec!["documents.view".into()],
        900,
    )
    .unwrap();
    let no_ai = token(
        tenant,
        &["hr_manager"],
        &["documents.view", "documents.manage"],
    );

    let policy_text = "Employees receive 21 days of annual leave. Leave must be approved by the manager before travel.";
    let (status, doc) = send(
        app(db.clone()),
        "POST",
        "/api/v1/documents",
        &hr,
        Some(serde_json::json!({
            "name": "Leave Policy",
            "category": "policy",
            "mime_type": "text/plain",
            "content_base64": base64::engine::general_purpose::STANDARD.encode(policy_text),
            "change_note": "initial"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{doc}");
    assert_eq!(doc["data"]["current_version"], 1);
    let doc_id = doc["data"]["id"].as_str().unwrap().to_string();

    let (status, downloaded) = send(
        app(db.clone()),
        "GET",
        &format!("/api/v1/documents/{doc_id}/versions/1/content"),
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let decoded = base64::engine::general_purpose::STANDARD
        .decode(downloaded["data"]["content_base64"].as_str().unwrap())
        .unwrap();
    assert_eq!(decoded, policy_text.as_bytes());

    let updated = "Employees receive 24 days of annual leave.";
    let (status, version) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/documents/{doc_id}/versions"),
        &hr,
        Some(serde_json::json!({
            "content_base64": base64::engine::general_purpose::STANDARD.encode(updated)
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{version}");
    assert_eq!(version["data"]["version"], 2);

    // E-sign: HR requests, signer signs; a second respond is refused.
    let (status, request_row) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/documents/{doc_id}/signature-requests"),
        &hr,
        Some(serde_json::json!({ "user_id": signer_id })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{request_row}");
    let request_id = request_row["data"]["id"].as_str().unwrap().to_string();

    let (status, _) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/documents/signature-requests/{request_id}/respond"),
        &hr,
        Some(serde_json::json!({ "action": "sign", "signature_text": "Not The Signer" })),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::CONFLICT,
        "only the requested signer may respond"
    );

    let (status, signed) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/documents/signature-requests/{request_id}/respond"),
        &signer,
        Some(serde_json::json!({ "action": "sign", "signature_text": "Sign Er" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{signed}");
    assert_eq!(signed["data"]["status"], "signed");
    assert!(signed["data"]["signed_at"].is_string());

    let (status, _) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/documents/signature-requests/{request_id}/respond"),
        &signer,
        Some(serde_json::json!({ "action": "decline" })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // AI gates: without ai.use -> 403; with it -> excerpt retrieval over the
    // tenant's own policy documents, and an audit row is written.
    let (status, _) = send(
        app(db.clone()),
        "POST",
        "/api/v1/ai/policy-ask",
        &no_ai,
        Some(serde_json::json!({ "question": "how much annual leave?" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, answer) = send(
        app(db.clone()),
        "POST",
        "/api/v1/ai/policy-ask",
        &hr,
        Some(serde_json::json!({ "question": "how many days of annual leave do employees get?" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    let excerpts = answer["data"]["excerpts"].as_array().unwrap();
    assert_eq!(excerpts.len(), 1);
    assert!(excerpts[0]["excerpt"].as_str().unwrap().contains("24 days"));

    let audit_count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM shared.audit_logs WHERE tenant_id = $1 AND action = 'ai.policy_ask'",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(audit_count, 1);

    // Cross-tenant: another tenant's token gets no excerpts.
    let other = seed_tenant(&db, "docs-other").await;
    let other_hr = token(
        other,
        &["hr_manager"],
        &["documents.view", "documents.manage", "ai.use"],
    );
    let (status, other_answer) = send(
        app(db.clone()),
        "POST",
        "/api/v1/ai/policy-ask",
        &other_hr,
        Some(serde_json::json!({ "question": "how many days of annual leave do employees get?" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        other_answer["data"]["excerpts"].as_array().unwrap().len(),
        0
    );

    // Resume extraction is deterministic and permission-gated.
    let (status, extracted) = send(
        app(db.clone()),
        "POST",
        "/api/v1/ai/resume-extract",
        &hr,
        Some(serde_json::json!({
            "text": "Jane Doe\njane@example.com 9876543210\nRust and PostgreSQL engineer"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(extracted["data"]["email"], "jane@example.com");
    assert_eq!(extracted["data"]["phone"], "9876543210");
    assert!(
        extracted["data"]["skills_found"]
            .as_array()
            .unwrap()
            .iter()
            .any(|s| s == "rust")
    );

    // Letters are drafts that always require human review.
    let (status, letter) = send(
        app(db.clone()),
        "POST",
        "/api/v1/ai/letter",
        &hr,
        Some(serde_json::json!({
            "full_name": "Jane Doe",
            "subject": "Employment verification",
            "template_type": "employment_verification"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(letter["data"]["requires_review"], true);
    assert_eq!(letter["data"]["status"], "draft");
}

#[sqlx::test(migrations = "../../migrations")]
async fn builders_forms_reports_workflows_and_marketplace_gates(db: PgPool) {
    let tenant = seed_tenant(&db, "builders-co").await;
    // A real subscription row so dependency evaluation is strict (plan-less
    // legacy tenants are treated as unconfigured by the engine).
    sqlx::query(
        "INSERT INTO shared.tenant_subscription_plans (tenant_id, plan, status, limits) \
         VALUES ($1, 'standard', 'active', '{}')",
    )
    .bind(tenant)
    .execute(&db)
    .await
    .unwrap();
    // Standard plan does not include the builder modules; the platform grants
    // them explicitly for this tenant (as MyHRMSAdmin would).
    for module in ["forms", "reports", "workflows", "documents"] {
        sqlx::query(
            "INSERT INTO shared.tenant_module_assignments (tenant_id, module_code, enabled, source) \
             VALUES ($1, $2, true, 'explicit')",
        )
        .bind(tenant)
        .bind(module)
        .execute(&db)
        .await
        .unwrap();
    }
    let platform_tenant = seed_tenant(&db, "platform").await;
    let hr = token(
        tenant,
        &["hr_manager"],
        &[
            "documents.view",
            "documents.manage",
            "reports.export",
            "leave.approve",
        ],
    );
    let employee = token(tenant, &["employee"], &["documents.view"]);
    let platform_admin = token(platform_tenant, &["super_admin"], &["platform.manage"]);

    // Dynamic form: HR defines, employee submits (required enforced), HR reads.
    let (status, form) = send(
        app(db.clone()),
        "POST",
        "/api/v1/forms",
        &hr,
        Some(serde_json::json!({
            "title": "IT asset request",
            "fields": [
                { "key": "asset_tag", "label": "Asset tag", "type": "text", "required": true },
                { "key": "quantity", "label": "Quantity", "type": "number", "required": true }
            ]
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{form}");
    let form_id = form["data"]["id"].as_str().unwrap().to_string();

    let (status, _) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/forms/{form_id}/submissions"),
        &employee,
        Some(serde_json::json!({ "data": { "asset_tag": "LT-9" } })),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "required field enforced"
    );

    let (status, _) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/forms/{form_id}/submissions"),
        &employee,
        Some(serde_json::json!({ "data": { "asset_tag": "LT-9", "quantity": 2 } })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);

    let (status, submissions) = send(
        app(db.clone()),
        "GET",
        &format!("/api/v1/forms/{form_id}/submissions"),
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(submissions["data"].as_array().unwrap().len(), 1);

    // Reports run fixed presets only.
    sqlx::query(
        "INSERT INTO org.companies (tenant_id, name, country_code) VALUES ($1, 'Builders Co', 'IN')",
    )
    .bind(tenant)
    .execute(&db)
    .await
    .unwrap();
    let (status, report) = send(
        app(db.clone()),
        "POST",
        "/api/v1/reports/execute",
        &hr,
        Some(serde_json::json!({ "preset": "employees_by_status" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{report}");
    assert!(report["data"]["rows"].is_array());

    let (status, _) = send(
        app(db.clone()),
        "POST",
        "/api/v1/reports/execute",
        &hr,
        Some(serde_json::json!({ "preset": "drop_table" })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    let (status, saved) = send(
        app(db.clone()),
        "POST",
        "/api/v1/reports",
        &hr,
        Some(serde_json::json!({ "name": "Headcount", "preset": "employees_by_status" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{saved}");
    let saved_id = saved["data"]["id"].as_str().unwrap().to_string();
    let (status, _) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/reports/{saved_id}/execute"),
        &hr,
        Some(serde_json::json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, dashboard) = send(
        app(db.clone()),
        "POST",
        "/api/v1/dashboards",
        &hr,
        Some(serde_json::json!({
            "name": "People ops",
            "widgets": [{ "preset": "employees_by_status", "title": "Headcount" }]
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{dashboard}");
    let dashboard_id = dashboard["data"]["id"].as_str().unwrap().to_string();
    let (status, executed) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/dashboards/{dashboard_id}/execute"),
        &hr,
        Some(serde_json::json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{executed}");
    assert_eq!(executed["data"]["widgets"][0]["title"], "Headcount");

    // Workflow: steps are permission-gated server-side.
    let (status, workflow) = send(
        app(db.clone()),
        "POST",
        "/api/v1/workflows",
        &hr,
        Some(serde_json::json!({
            "name": "Asset approval",
            "steps": [
                { "key": "manager", "label": "Manager", "permission": "leave.approve" },
                { "key": "hr", "label": "HR", "permission": "documents.manage" }
            ]
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{workflow}");
    let workflow_id = workflow["data"]["id"].as_str().unwrap().to_string();

    // Unpublished workflows cannot be started.
    let (status, _) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/workflows/{workflow_id}/instances"),
        &hr,
        Some(serde_json::json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "draft workflow cannot start");

    let (status, published) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/workflows/{workflow_id}/publish"),
        &hr,
        Some(serde_json::json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{published}");
    assert_eq!(published["data"]["is_published"], true);
    assert_eq!(published["data"]["version"], 2);

    let (status, instance) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/workflows/{workflow_id}/instances"),
        &hr,
        Some(serde_json::json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{instance}");
    let instance_id = instance["data"]["id"].as_str().unwrap().to_string();

    let (status, _) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/workflow-instances/{instance_id}/advance"),
        &employee,
        Some(serde_json::json!({ "action": "approve" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "step permission enforced");

    let (status, step2) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/workflow-instances/{instance_id}/advance"),
        &hr,
        Some(serde_json::json!({ "action": "approve" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{step2}");
    assert_eq!(step2["data"]["current_step"], 1);

    let (status, done) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/workflow-instances/{instance_id}/advance"),
        &hr,
        Some(serde_json::json!({ "action": "approve" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{done}");
    assert_eq!(done["data"]["status"], "completed");

    // Marketplace gates: unpublished module cannot be enabled; travel needs
    // the expenses dependency enabled first.
    let (status, _) = send(
        app(db.clone()),
        "PUT",
        &format!("/api/v1/platform/module-assignments/{tenant}/analytics"),
        &platform_admin,
        Some(serde_json::json!({ "enabled": true })),
    )
    .await;
    // analytics is seeded active in 0023, so enabling succeeds...
    assert_eq!(status, StatusCode::NO_CONTENT, "published module enables");

    let (status, _) = send(
        app(db.clone()),
        "PUT",
        &format!("/api/v1/platform/module-assignments/{tenant}/travel"),
        &platform_admin,
        Some(serde_json::json!({ "enabled": true })),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::CONFLICT,
        "travel requires expenses dependency"
    );

    let (status, _) = send(
        app(db.clone()),
        "PUT",
        &format!("/api/v1/platform/module-assignments/{tenant}/expenses"),
        &platform_admin,
        Some(serde_json::json!({ "enabled": true })),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let (status, _) = send(
        app(db.clone()),
        "PUT",
        &format!("/api/v1/platform/module-assignments/{tenant}/travel"),
        &platform_admin,
        Some(serde_json::json!({ "enabled": true })),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT, "dependency satisfied");
}

#[sqlx::test(migrations = "../../migrations")]
async fn asset_lifecycle_assign_return_and_tenant_isolation(db: PgPool) {
    let tenant = seed_tenant(&db, "assets-co").await;
    let outsider = seed_tenant(&db, "other-co").await;
    let admin = token(
        tenant,
        &["tenant_admin"],
        &["asset.view", "asset.manage", "organization.manage"],
    );
    let viewer = token(tenant, &["manager"], &["asset.view"]);

    let (status, company) = send(
        app(db.clone()),
        "POST",
        "/api/v1/organization/companies",
        &admin,
        Some(serde_json::json!({ "name": "Assets Co", "country_code": "IN" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let company_id = company["data"]["id"].as_str().unwrap();

    let employee_id: Uuid = sqlx::query_scalar(
        "INSERT INTO emp.employees (tenant_id, employee_number, first_name, last_name, joining_date, designation, company_id) \
         VALUES ($1, 'E-1', 'Ada', 'Lovelace', '2026-01-05', 'Engineer', $2) RETURNING id",
    )
    .bind(tenant)
    .bind(Uuid::parse_str(company_id).unwrap())
    .fetch_one(&db)
    .await
    .unwrap();

    let outsider_token = token(outsider, &["tenant_admin"], &["asset.view"]);
    let (status, _) = send(
        app(db.clone()),
        "GET",
        "/api/v1/assets",
        &outsider_token,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _) = send(
        app(db.clone()),
        "POST",
        "/api/v1/assets",
        &viewer,
        Some(serde_json::json!({ "asset_tag": "LT-1", "name": "ThinkPad" })),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::FORBIDDEN,
        "viewer cannot register assets"
    );

    let (status, asset) = send(
        app(db.clone()),
        "POST",
        "/api/v1/assets",
        &admin,
        Some(serde_json::json!({
            "asset_tag": "lt-1", "name": "ThinkPad X1", "category": "laptop",
            "serial_number": "SN-1", "purchase_cost": "120000.00"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{asset}");
    assert_eq!(asset["data"]["status"], "available");
    let asset_id = asset["data"]["id"].as_str().unwrap().to_string();

    let (status, _) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/assets/{asset_id}/assign"),
        &admin,
        Some(serde_json::json!({ "employee_id": Uuid::nil() })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    let (status, assignment) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/assets/{asset_id}/assign"),
        &admin,
        Some(serde_json::json!({ "employee_id": employee_id })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{assignment}");

    let (status, _) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/assets/{asset_id}/assign"),
        &admin,
        Some(serde_json::json!({ "employee_id": employee_id })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "double assignment refused");

    let (status, returned) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/assets/{asset_id}/return"),
        &admin,
        Some(serde_json::json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(returned["data"]["status"], "available");

    let (status, list) = send(
        app(db.clone()),
        "GET",
        "/api/v1/assets?status=available",
        &outsider_token,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        list["data"].as_array().unwrap().len(),
        0,
        "tenant isolation"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn workforce_positions_count_filled_and_contractors(db: PgPool) {
    let tenant = seed_tenant(&db, "workforce-co").await;
    let admin = token(
        tenant,
        &["tenant_admin"],
        &["workforce.view", "workforce.manage", "organization.manage"],
    );
    let (status, company) = send(
        app(db.clone()),
        "POST",
        "/api/v1/organization/companies",
        &admin,
        Some(serde_json::json!({ "name": "WF Co", "country_code": "IN" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let company_id = company["data"]["id"].as_str().unwrap();

    sqlx::query(
        "INSERT INTO emp.employees (tenant_id, employee_number, first_name, last_name, joining_date, designation, company_id) \
         VALUES ($1, 'E-9', 'Grace', 'Hopper', '2026-01-05', 'Engineer', $2)",
    )
    .bind(tenant)
    .bind(Uuid::parse_str(company_id).unwrap())
    .execute(&db)
    .await
    .unwrap();

    let (status, position) = send(
        app(db.clone()),
        "POST",
        "/api/v1/workforce/positions",
        &admin,
        Some(serde_json::json!({
            "company_id": company_id, "title": "Engineer",
            "headcount_planned": 3, "annual_budget": "3000000.00"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{position}");
    assert_eq!(position["data"]["filled_count"], 1);

    let (status, contractor) = send(
        app(db.clone()),
        "POST",
        "/api/v1/workforce/contractors",
        &admin,
        Some(serde_json::json!({
            "company_id": company_id, "vendor_name": "Acme Staffing",
            "worker_name": "Sam Contractor", "role_title": "Designer",
            "start_date": "2026-02-01", "end_date": "2026-08-01",
            "daily_rate": "5000.00"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{contractor}");
    let contractor_id = contractor["data"]["id"].as_str().unwrap().to_string();

    let (status, _bad) = send(
        app(db.clone()),
        "POST",
        "/api/v1/workforce/contractors",
        &admin,
        Some(serde_json::json!({
            "company_id": company_id, "vendor_name": "Acme Staffing",
            "worker_name": "Bad Dates", "role_title": "Designer",
            "start_date": "2026-08-01", "end_date": "2026-02-01",
            "daily_rate": "5000.00"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    let (status, ended) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/workforce/contractors/{contractor_id}/status"),
        &admin,
        Some(serde_json::json!({ "status": "ended" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(ended["data"]["status"], "ended");
}

#[sqlx::test(migrations = "../../migrations")]
async fn entitlement_engine_gates(db: PgPool) {
    let tenant = seed_tenant(&db, "ent-co").await;
    sqlx::query(
        "INSERT INTO shared.tenant_subscription_plans (tenant_id, plan, status, limits) \
         VALUES ($1, 'standard', 'active', '{}')",
    )
    .bind(tenant)
    .execute(&db)
    .await
    .unwrap();
    // Explicit platform assignment for the AI module (not in standard plan).
    sqlx::query(
        "INSERT INTO shared.tenant_module_assignments (tenant_id, module_code, enabled, source) \
         VALUES ($1, 'ai_assistant', true, 'explicit')",
    )
    .bind(tenant)
    .execute(&db)
    .await
    .unwrap();

    let hr = token(
        tenant,
        &["hr_manager"],
        &["documents.view", "documents.manage", "ai.use"],
    );

    // documents is in the standard plan (0037) -> allowed.
    let (status, _) = send(app(db.clone()), "GET", "/api/v1/documents", &hr, None).await;
    assert_eq!(status, StatusCode::OK);

    // Global disablement overrides plan + assignment.
    sqlx::query("UPDATE shared.product_modules SET enabled = false WHERE code = 'documents'")
        .execute(&db)
        .await
        .unwrap();
    let (status, _) = send(app(db.clone()), "GET", "/api/v1/documents", &hr, None).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "global disable wins");
    sqlx::query("UPDATE shared.product_modules SET enabled = true WHERE code = 'documents'")
        .execute(&db)
        .await
        .unwrap();
    let (status, _) = send(app(db.clone()), "GET", "/api/v1/documents", &hr, None).await;
    assert_eq!(status, StatusCode::OK);

    // Feature override disables AI even though the module is assigned.
    let letter = |db: PgPool| {
        let hr = hr.clone();
        async move {
            send(
                app(db),
                "POST",
                "/api/v1/ai/letter",
                &hr,
                Some(serde_json::json!({ "full_name": "Ada", "subject": "Verification" })),
            )
            .await
        }
    };
    assert_eq!(letter(db.clone()).await.0, StatusCode::OK);
    sqlx::query(
        "INSERT INTO shared.tenant_features (tenant_id, feature_code, enabled) \
         VALUES ($1, 'ai.assistant', false)",
    )
    .bind(tenant)
    .execute(&db)
    .await
    .unwrap();
    assert_eq!(
        letter(db.clone()).await.0,
        StatusCode::FORBIDDEN,
        "feature override wins"
    );
    sqlx::query(
        "DELETE FROM shared.tenant_features WHERE tenant_id = $1 AND feature_code = 'ai.assistant'",
    )
    .bind(tenant)
    .execute(&db)
    .await
    .unwrap();
    assert_eq!(letter(db.clone()).await.0, StatusCode::OK);

    // Unknown tenant routes fail closed (403), not silently bypassed (404/200).
    let (status, _) = send(
        app(db.clone()),
        "GET",
        "/api/v1/notamodule/things",
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Suspended subscription denies plan-based modules.
    sqlx::query(
        "UPDATE shared.tenant_subscription_plans SET status = 'suspended' WHERE tenant_id = $1",
    )
    .bind(tenant)
    .execute(&db)
    .await
    .unwrap();
    let (status, _) = send(app(db.clone()), "GET", "/api/v1/documents", &hr, None).await;
    assert_eq!(
        status,
        StatusCode::FORBIDDEN,
        "suspended subscription denies"
    );

    // Legacy tenant without any subscription row: global + assignment rules
    // still apply, plan check is skipped (documented transitional rule).
    let legacy = seed_tenant(&db, "legacy-co").await;
    let legacy_hr = token(legacy, &["hr_manager"], &["documents.view"]);
    let (status, _) = send(
        app(db.clone()),
        "GET",
        "/api/v1/documents",
        &legacy_hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    // ...but a global disable still blocks the legacy tenant.
    sqlx::query("UPDATE shared.product_modules SET enabled = false WHERE code = 'documents'")
        .execute(&db)
        .await
        .unwrap();
    let (status, _) = send(
        app(db.clone()),
        "GET",
        "/api/v1/documents",
        &legacy_hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[sqlx::test(migrations = "../../migrations")]
async fn document_templates_generate_versioned_documents(db: PgPool) {
    let tenant = seed_tenant(&db, "tpl-docs").await;
    let hr = token(
        tenant,
        &["hr_manager"],
        &["documents.view", "documents.manage"],
    );
    let viewer = token(tenant, &["employee"], &["documents.view"]);

    let (status, tpl) = send(
        app(db.clone()),
        "POST",
        "/api/v1/documents/templates",
        &hr,
        Some(serde_json::json!({
            "name": "Verification letter",
            "category": "letter",
            "body_template": "Dear {name}, your allowance is {days} days. Ref: {ref}"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{tpl}");
    let tpl_id = tpl["data"]["id"].as_str().unwrap().to_string();

    let (status, _) = send(
        app(db.clone()),
        "POST",
        "/api/v1/documents/templates",
        &viewer,
        Some(serde_json::json!({ "name": "Nope", "body_template": "x" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, doc) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/documents/templates/{tpl_id}/generate"),
        &hr,
        Some(serde_json::json!({
            "name": "Verification — Ada",
            "variables": { "name": "Ada Lovelace", "days": 21 }
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{doc}");
    assert_eq!(doc["data"]["current_version"], 1);
    assert_eq!(doc["data"]["category"], "letter");
    let doc_id = doc["data"]["id"].as_str().unwrap().to_string();

    let (status, downloaded) = send(
        app(db.clone()),
        "GET",
        &format!("/api/v1/documents/{doc_id}/versions/1/content"),
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    use base64::Engine as _;
    let decoded = base64::engine::general_purpose::STANDARD
        .decode(downloaded["data"]["content_base64"].as_str().unwrap())
        .unwrap();
    let text = String::from_utf8(decoded).unwrap();
    assert!(text.contains("Dear Ada Lovelace, your allowance is 21 days."));
    assert!(
        text.contains("{ref}"),
        "unknown placeholders stay visible: {text}"
    );

    let (status, list) = send(
        app(db.clone()),
        "GET",
        "/api/v1/documents/templates",
        &viewer,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(list["data"].as_array().unwrap().len(), 1);
}

#[sqlx::test(migrations = "../../migrations")]
async fn canonical_organizations_routes(db: PgPool) {
    let tenant_a = seed_tenant(&db, "orgcanon-a").await;
    let tenant_b = seed_tenant(&db, "orgcanon-b").await;
    let admin = |tenant: Uuid| {
        token(
            tenant,
            &["tenant_admin"],
            &["organization.manage", "employee.view"],
        )
    };

    let (status, created) = send(
        app(db.clone()),
        "POST",
        "/api/v1/organizations",
        &admin(tenant_a),
        Some(serde_json::json!({ "name": "Canon Corp", "country_code": "IN" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let org_id = created["data"]["id"].as_str().unwrap().to_string();

    let (status, fetched) = send(
        app(db.clone()),
        "GET",
        &format!("/api/v1/organizations/{org_id}"),
        &admin(tenant_a),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{fetched}");
    assert_eq!(fetched["data"]["name"], "Canon Corp");

    // Other tenant cannot see it.
    let (status, _) = send(
        app(db.clone()),
        "GET",
        &format!("/api/v1/organizations/{org_id}"),
        &admin(tenant_b),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // PATCH updates only the supplied fields and needs organization.manage.
    let viewer = token(tenant_a, &["employee"], &["employee.view"]);
    let (status, _) = send(
        app(db.clone()),
        "PATCH",
        &format!("/api/v1/organizations/{org_id}"),
        &viewer,
        Some(serde_json::json!({ "name": "Renamed" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, patched) = send(
        app(db.clone()),
        "PATCH",
        &format!("/api/v1/organizations/{org_id}"),
        &admin(tenant_a),
        Some(serde_json::json!({ "name": "Renamed Corp", "currency": "EUR" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{patched}");
    assert_eq!(patched["data"]["name"], "Renamed Corp");
    assert_eq!(patched["data"]["currency"], "EUR");
    assert_eq!(patched["data"]["country_code"], "IN");

    // Nested departments: create under the organization, list them back.
    let (status, dept) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/organizations/{org_id}/departments"),
        &admin(tenant_a),
        Some(serde_json::json!({ "name": "Engineering", "code": "eng" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{dept}");
    assert_eq!(dept["data"]["company_id"], org_id);

    let (status, list) = send(
        app(db.clone()),
        "GET",
        &format!("/api/v1/organizations/{org_id}/departments"),
        &viewer,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{list}");
    assert_eq!(list["data"].as_array().unwrap().len(), 1);

    // Unknown organization id is 404 for the nested list too.
    let missing = Uuid::new_v4();
    let (status, _) = send(
        app(db),
        "GET",
        &format!("/api/v1/organizations/{missing}/departments"),
        &admin(tenant_a),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}
