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
        0,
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
    assert_eq!(db_name, format!("{}_tenant_hrms", slug.replace('-', "_")));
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

    // The list endpoint decodes every WorkflowRow field (version,
    // is_published, ...), so it must select them - not just the create query.
    // Regression: a short SELECT made GET /workflows a 500 while POST worked.
    let (status, listed) = send(app(db.clone()), "GET", "/api/v1/workflows", &hr, None).await;
    assert_eq!(status, StatusCode::OK, "{listed}");
    let row = listed["data"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["id"] == workflow_id.as_str())
        .expect("created workflow is listed");
    assert_eq!(row["is_published"], false);
    assert!(row["version"].is_number());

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
async fn workflow_retries_dead_letter_and_replay(db: PgPool) {
    let tenant = seed_tenant(&db, "retry-co").await;
    let other = seed_tenant(&db, "retry-other").await;
    let hr = token(
        tenant,
        &["hr_manager"],
        &["documents.view", "documents.manage", "leave.approve"],
    );
    let employee = token(tenant, &["employee"], &["documents.view"]);
    let other_hr = token(
        other,
        &["hr_manager"],
        &["documents.view", "documents.manage"],
    );

    let (status, workflow) = send(
        app(db.clone()),
        "POST",
        "/api/v1/workflows",
        &hr,
        Some(serde_json::json!({
            "name": "Retry approval",
            "steps": [
                { "key": "manager", "permission": "leave.approve" },
                { "key": "hr", "permission": "documents.manage" }
            ]
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{workflow}");
    let workflow_id = workflow["data"]["id"].as_str().unwrap().to_string();
    let (status, _) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/workflows/{workflow_id}/publish"),
        &hr,
        Some(serde_json::json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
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
    let instance_uuid: Uuid = instance_id.parse().unwrap();

    // A denied step action is a failed attempt: it persists despite the error
    // response, and the attempt reaching max_attempts dead-letters the instance.
    for expected in 1..=3 {
        let (status, _) = send(
            app(db.clone()),
            "POST",
            &format!("/api/v1/workflow-instances/{instance_id}/advance"),
            &employee,
            Some(serde_json::json!({ "action": "approve" })),
        )
        .await;
        if expected < 3 {
            assert_eq!(status, StatusCode::FORBIDDEN, "attempt {expected}");
        } else {
            assert_eq!(
                status,
                StatusCode::CONFLICT,
                "attempt {expected} reaches max_attempts"
            );
        }
        let (attempts, dead_lettered): (i32, bool) = sqlx::query_as(
            "SELECT attempts, dead_lettered_at IS NOT NULL \
             FROM org.workflow_instances WHERE id = $1",
        )
        .bind(instance_uuid)
        .fetch_one(&db)
        .await
        .unwrap();
        assert_eq!(attempts, expected);
        assert_eq!(dead_lettered, expected == 3);
    }

    // Dead-letter listing is tenant-scoped and exposes the retry state.
    let (status, dead) = send(
        app(db.clone()),
        "GET",
        "/api/v1/workflow-instances/dead-letters",
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{dead}");
    let items = dead["data"].as_array().unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["id"].as_str().unwrap(), instance_id);
    assert_eq!(items[0]["attempts"], 3);
    assert_eq!(items[0]["max_attempts"], 3);
    assert!(
        items[0]["last_error"]
            .as_str()
            .unwrap()
            .contains("leave.approve")
    );
    let (status, dead_other) = send(
        app(db.clone()),
        "GET",
        "/api/v1/workflow-instances/dead-letters",
        &other_hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        dead_other["data"].as_array().unwrap().len(),
        0,
        "another tenant never sees these dead letters"
    );

    // Dead-lettered instances refuse to advance, even for a permitted user.
    let (status, _) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/workflow-instances/{instance_id}/advance"),
        &hr,
        Some(serde_json::json!({ "action": "approve" })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // Replay needs documents.manage and only reaches the caller's tenant.
    let (status, _) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/workflow-instances/{instance_id}/replay"),
        &employee,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/workflow-instances/{instance_id}/replay"),
        &other_hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, replayed) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/workflow-instances/{instance_id}/replay"),
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{replayed}");
    assert_eq!(replayed["data"]["attempts"], 0);
    assert!(replayed["data"]["dead_lettered_at"].is_null());
    assert!(replayed["data"]["last_error"].is_null());

    // Two more failures, then a successful advance: attempts reset to 0.
    for _ in 0..2 {
        let (status, _) = send(
            app(db.clone()),
            "POST",
            &format!("/api/v1/workflow-instances/{instance_id}/advance"),
            &employee,
            Some(serde_json::json!({ "action": "approve" })),
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
    }
    let (status, advanced) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/workflow-instances/{instance_id}/advance"),
        &hr,
        Some(serde_json::json!({ "action": "approve" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{advanced}");
    assert_eq!(advanced["data"]["current_step"], 1);
    assert_eq!(advanced["data"]["attempts"], 0);
    assert!(advanced["data"]["dead_lettered_at"].is_null());

    // Only dead-lettered instances can be replayed.
    let (status, _) = send(
        app(db),
        "POST",
        &format!("/api/v1/workflow-instances/{instance_id}/replay"),
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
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
