//! Database-backed tests for the privacy lifecycle foundation: request
//! workflow, legal-hold block, tenant isolation, consent upsert, retention
//! policy validation and permission denials.

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode};
use hrms_organization::api;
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
    api::router(db, jwt_config(), "integration-internal-token".into())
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

fn token_for(user: Uuid, tenant: Uuid, roles: &[&str], perms: &[&str]) -> String {
    issue(
        &jwt_config(),
        user,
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

async fn audit_count(db: &PgPool, tenant: Uuid, action: &str) -> i64 {
    sqlx::query_scalar(
        "SELECT count(*) FROM shared.audit_logs WHERE tenant_id = $1 AND action = $2",
    )
    .bind(tenant)
    .bind(action)
    .fetch_one(db)
    .await
    .unwrap()
}

fn admin(tenant: Uuid) -> String {
    token(tenant, &["tenant_admin"], &["privacy.manage"])
}

#[sqlx::test(migrations = "../../migrations")]
async fn request_lifecycle_is_tenant_scoped_and_audited(db: PgPool) {
    let tenant_a = seed_tenant(&db, "privacy-a").await;
    let tenant_b = seed_tenant(&db, "privacy-b").await;
    let admin_a = admin(tenant_a);
    let admin_b = admin(tenant_b);

    let (status, created) = send(
        app(db.clone()),
        "POST",
        "/api/v1/privacy/requests",
        &admin_a,
        Some(serde_json::json!({
            "request_type": "access",
            "subject_email": "Subject@Example.com",
            "details": { "channel": "email" },
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let id = created["data"]["id"].as_str().unwrap().to_string();
    assert_eq!(created["data"]["status"], "received");
    assert_eq!(created["data"]["subject_email"], "subject@example.com");
    assert!(
        created["meta"]["notice"]
            .as_str()
            .unwrap()
            .contains("operational tooling")
    );

    // Tenant B cannot see or read tenant A's request.
    let (status, body) = send(
        app(db.clone()),
        "GET",
        &format!("/api/v1/privacy/requests/{id}"),
        &admin_b,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");

    // Move through review and fulfil with a decision note.
    let (status, reviewed) = send(
        app(db.clone()),
        "PATCH",
        &format!("/api/v1/privacy/requests/{id}"),
        &admin_a,
        Some(serde_json::json!({ "status": "in_review" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{reviewed}");
    assert_eq!(reviewed["data"]["status"], "in_review");

    let (status, fulfilled) = send(
        app(db.clone()),
        "PATCH",
        &format!("/api/v1/privacy/requests/{id}"),
        &admin_a,
        Some(serde_json::json!({
            "status": "fulfilled",
            "decision_note": "Export assembled and delivered securely.",
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{fulfilled}");
    assert_eq!(fulfilled["data"]["status"], "fulfilled");
    assert!(fulfilled["data"]["decided_at"].is_string());
    assert!(fulfilled["data"]["decided_by"].is_string());

    // Invalid status values are rejected.
    let (status, _) = send(
        app(db.clone()),
        "PATCH",
        &format!("/api/v1/privacy/requests/{id}"),
        &admin_a,
        Some(serde_json::json!({ "status": "closed" })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    // Every mutation left an audit row in the tenant's audit log.
    assert_eq!(
        audit_count(&db, tenant_a, "privacy.request_created").await,
        1
    );
    assert_eq!(
        audit_count(&db, tenant_a, "privacy.request_updated").await,
        2
    );
    assert_eq!(
        audit_count(&db, tenant_b, "privacy.request_created").await,
        0
    );

    let (status, listed) = send(
        app(db),
        "GET",
        "/api/v1/privacy/requests?status=fulfilled",
        &admin_a,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(listed["data"].as_array().unwrap().len(), 1);
}

#[sqlx::test(migrations = "../../migrations")]
async fn legal_hold_blocks_fulfilment(db: PgPool) {
    let tenant = seed_tenant(&db, "privacy-hold").await;
    let admin = admin(tenant);
    let (_, created) = send(
        app(db.clone()),
        "POST",
        "/api/v1/privacy/requests",
        &admin,
        Some(serde_json::json!({
            "request_type": "erasure",
            "subject_email": "person@example.com",
        })),
    )
    .await;
    let id = created["data"]["id"].as_str().unwrap().to_string();

    let (status, held) = send(
        app(db.clone()),
        "PATCH",
        &format!("/api/v1/privacy/requests/{id}"),
        &admin,
        Some(serde_json::json!({ "legal_hold": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{held}");
    assert_eq!(held["data"]["legal_hold"], true);

    let (status, body) = send(
        app(db.clone()),
        "PATCH",
        &format!("/api/v1/privacy/requests/{id}"),
        &admin,
        Some(serde_json::json!({ "status": "fulfilled" })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"]["code"], "CONFLICT");

    // Rejecting under hold is allowed; only fulfilment is blocked.
    let (status, rejected) = send(
        app(db.clone()),
        "PATCH",
        &format!("/api/v1/privacy/requests/{id}"),
        &admin,
        Some(serde_json::json!({ "status": "rejected" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{rejected}");

    // Release the hold, then fulfilment succeeds.
    let (status, released) = send(
        app(db.clone()),
        "PATCH",
        &format!("/api/v1/privacy/requests/{id}"),
        &admin,
        Some(serde_json::json!({ "legal_hold": false, "status": "fulfilled" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{released}");
    assert_eq!(released["data"]["status"], "fulfilled");
}

#[sqlx::test(migrations = "../../migrations")]
async fn consent_upsert_keeps_one_row_per_purpose(db: PgPool) {
    let tenant = seed_tenant(&db, "privacy-consent").await;
    let user = Uuid::new_v4();
    let employee = token_for(user, tenant, &["employee"], &[]);

    let (status, first) = send(
        app(db.clone()),
        "PUT",
        "/api/v1/privacy/consents",
        &employee,
        Some(serde_json::json!({
            "purpose": "Marketing Emails",
            "granted": true,
            "policy_version": "2026-01",
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{first}");
    assert_eq!(first["data"]["purpose"], "marketing emails");
    let id = first["data"]["id"].as_str().unwrap().to_string();

    // A change of mind updates the same row instead of appending.
    let (status, second) = send(
        app(db.clone()),
        "PUT",
        "/api/v1/privacy/consents",
        &employee,
        Some(serde_json::json!({
            "purpose": "marketing emails",
            "granted": false,
            "policy_version": "2026-02",
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{second}");
    assert_eq!(second["data"]["id"], id);
    assert_eq!(second["data"]["granted"], false);
    assert_eq!(second["data"]["policy_version"], "2026-02");

    let rows: i64 =
        sqlx::query_scalar("SELECT count(*) FROM shared.consent_records WHERE tenant_id = $1")
            .bind(tenant)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(rows, 1);

    // Another user's decisions are invisible to this user.
    let other = token_for(Uuid::new_v4(), tenant, &["employee"], &[]);
    let (_, other_list) = send(
        app(db.clone()),
        "GET",
        "/api/v1/privacy/consents",
        &other,
        None,
    )
    .await;
    assert_eq!(other_list["data"].as_array().unwrap().len(), 0);

    let (_, own_list) = send(
        app(db.clone()),
        "GET",
        "/api/v1/privacy/consents",
        &employee,
        None,
    )
    .await;
    assert_eq!(own_list["data"].as_array().unwrap().len(), 1);
    assert_eq!(
        audit_count(&db, tenant, "privacy.consent_recorded").await,
        2
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn retention_policy_validation_and_upsert(db: PgPool) {
    let tenant = seed_tenant(&db, "privacy-retention").await;
    let admin = admin(tenant);

    for invalid in [
        serde_json::json!({ "data_class": "audit_logs", "retain_days": 0 }),
        serde_json::json!({ "data_class": "Audit Logs!", "retain_days": 30 }),
        serde_json::json!({ "data_class": "audit_logs", "retain_days": 40000 }),
    ] {
        let (status, body) = send(
            app(db.clone()),
            "PUT",
            "/api/v1/privacy/retention-policies",
            &admin,
            Some(invalid),
        )
        .await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    }

    let (status, saved) = send(
        app(db.clone()),
        "PUT",
        "/api/v1/privacy/retention-policies",
        &admin,
        Some(serde_json::json!({
            "data_class": "audit_logs",
            "retain_days": 365,
            "legal_basis": "statutory record-keeping",
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    assert_eq!(saved["data"]["tenant_id"], tenant.to_string());
    assert_eq!(saved["data"]["retain_days"], 365);

    // Upsert changes the value, not the row count.
    let (status, updated) = send(
        app(db.clone()),
        "PUT",
        "/api/v1/privacy/retention-policies",
        &admin,
        Some(serde_json::json!({ "data_class": "audit_logs", "retain_days": 730 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{updated}");
    assert_eq!(updated["data"]["id"], saved["data"]["id"]);
    assert_eq!(updated["data"]["retain_days"], 730);

    let (status, listed) = send(
        app(db.clone()),
        "GET",
        "/api/v1/privacy/retention-policies",
        &admin,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let rows = listed["data"].as_array().unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["retain_days"], 730);

    // A tenant request never writes a platform-wide default (tenant_id NULL).
    let platform_rows: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM shared.retention_policies WHERE tenant_id IS NULL",
    )
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(platform_rows, 0);

    assert_eq!(
        audit_count(&db, tenant, "privacy.retention_policy_updated").await,
        2
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn privacy_manage_permission_is_enforced(db: PgPool) {
    let tenant = seed_tenant(&db, "privacy-perms").await;
    let employee = token(tenant, &["employee"], &["employee.view"]);

    for (method, path, body) in [
        ("GET", "/api/v1/privacy/requests", None),
        (
            "POST",
            "/api/v1/privacy/requests",
            Some(serde_json::json!({
                "request_type": "access",
                "subject_email": "subject@example.com",
            })),
        ),
        ("GET", "/api/v1/privacy/retention-policies", None),
        (
            "PUT",
            "/api/v1/privacy/retention-policies",
            Some(serde_json::json!({ "data_class": "audit_logs", "retain_days": 30 })),
        ),
    ] {
        let (status, _) = send(app(db.clone()), method, path, &employee, body).await;
        assert_eq!(
            status,
            StatusCode::FORBIDDEN,
            "{method} {path} must require privacy.manage"
        );
    }

    // Consent is self-service: no manage permission needed.
    let (status, _) = send(app(db), "GET", "/api/v1/privacy/consents", &employee, None).await;
    assert_eq!(status, StatusCode::OK);
}
