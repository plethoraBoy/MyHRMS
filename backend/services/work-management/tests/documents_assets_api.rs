//! Database-backed API tests for the work-management deployable (documents,
//! document templates, assets). Re-homed from the organization suite when
//! those modules were extracted, plus entitlement gating for the documents
//! module.

use std::time::Duration;

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode};
use hrms_database::TenantPools;
use hrms_security::{JwtConfig, issue};
use serde_json::Value;
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

fn jwt_config() -> JwtConfig {
    JwtConfig {
        secret: "integration-test-secret-at-least-32b".into(),
        issuer: "hrms-test".into(),
    }
}

fn app(db: PgPool) -> Router {
    let pools = TenantPools::new(db.clone(), 2);
    hrms_work_management::api_router(db, jwt_config(), "integration-internal-token".into())
        .layer(axum::extract::Extension(pools))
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

/// The module entitlement decision is cached for 5 s per tenant/module.
async fn entitlement_cache_expires() {
    tokio::time::sleep(Duration::from_secs(6)).await;
}

#[sqlx::test(migrations = "../../migrations")]
async fn documents_versioning_and_signature_flow(db: PgPool) {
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
        &["documents.view", "documents.manage"],
    );
    let signer = issue(
        &jwt_config(),
        signer_id,
        tenant,
        vec!["employee".into()],
        vec!["documents.view".into()],
        0,
        900,
    )
    .unwrap();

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
async fn asset_lifecycle_assign_return_and_tenant_isolation(db: PgPool) {
    let tenant = seed_tenant(&db, "assets-co").await;
    let outsider = seed_tenant(&db, "other-co").await;
    let admin = token(
        tenant,
        &["tenant_admin"],
        &["asset.view", "asset.manage", "organization.manage"],
    );
    let viewer = token(tenant, &["manager"], &["asset.view"]);

    let company_id: Uuid = sqlx::query_scalar(
        "INSERT INTO org.companies (tenant_id, name, country_code) VALUES ($1, 'Assets Co', 'IN') RETURNING id",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .unwrap();

    let employee_id: Uuid = sqlx::query_scalar(
        "INSERT INTO emp.employees (tenant_id, employee_number, first_name, last_name, joining_date, designation, company_id) \
         VALUES ($1, 'E-1', 'Ada', 'Lovelace', '2026-01-05', 'Engineer', $2) RETURNING id",
    )
    .bind(tenant)
    .bind(company_id)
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
async fn documents_module_entitlement_gates(db: PgPool) {
    let tenant = seed_tenant(&db, "ent-co").await;
    sqlx::query(
        "INSERT INTO shared.tenant_subscription_plans (tenant_id, plan, status, limits) \
         VALUES ($1, 'standard', 'active', '{}')",
    )
    .bind(tenant)
    .execute(&db)
    .await
    .unwrap();

    let hr = token(
        tenant,
        &["hr_manager"],
        &["documents.view", "documents.manage"],
    );

    // documents is in the standard plan (0037) -> allowed.
    let (status, _) = send(app(db.clone()), "GET", "/api/v1/documents", &hr, None).await;
    assert_eq!(status, StatusCode::OK);

    // Global disablement overrides plan + assignment.
    sqlx::query("UPDATE shared.product_modules SET enabled = false WHERE code = 'documents'")
        .execute(&db)
        .await
        .unwrap();
    entitlement_cache_expires().await;
    let (status, _) = send(app(db.clone()), "GET", "/api/v1/documents", &hr, None).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "global disable wins");
    sqlx::query("UPDATE shared.product_modules SET enabled = true WHERE code = 'documents'")
        .execute(&db)
        .await
        .unwrap();
    entitlement_cache_expires().await;
    let (status, _) = send(app(db.clone()), "GET", "/api/v1/documents", &hr, None).await;
    assert_eq!(status, StatusCode::OK);

    // Suspended subscription denies plan-based modules (no explicit
    // assignment for documents, so the plan status applies).
    sqlx::query(
        "UPDATE shared.tenant_subscription_plans SET status = 'suspended' WHERE tenant_id = $1",
    )
    .bind(tenant)
    .execute(&db)
    .await
    .unwrap();
    entitlement_cache_expires().await;
    let (status, _) = send(app(db.clone()), "GET", "/api/v1/documents", &hr, None).await;
    assert_eq!(
        status,
        StatusCode::FORBIDDEN,
        "suspended subscription denies"
    );

    // A legacy tenant without any subscription row: global + assignment rules
    // still apply, the plan check is skipped (documented transitional rule).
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
}
