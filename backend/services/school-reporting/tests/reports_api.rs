//! Database-backed tests for the school-reporting service: dashboard and
//! report reads, export jobs, authorization, isolation, and the authentication
//! requirement on the legacy report-builder proxy.

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode};
use hrms_security::{JwtConfig, issue};
use serde_json::{Value, json};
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
    hrms_school_reporting::api::router(db, jwt_config(), "integration-internal-token".into())
}

async fn seed_tenant(db: &PgPool, slug: &str) -> Uuid {
    sqlx::query_scalar("INSERT INTO org.tenants (name, slug) VALUES ($1, $1) RETURNING id")
        .bind(slug)
        .fetch_one(db)
        .await
        .unwrap()
}

async fn seed_user(db: &PgPool, tenant: Uuid, email: &str) -> Uuid {
    sqlx::query_scalar(
        "INSERT INTO auth.users (tenant_id, email, full_name, password_hash) \
         VALUES ($1, $2, 'Test User', 'hash') RETURNING id",
    )
    .bind(tenant)
    .bind(email)
    .fetch_one(db)
    .await
    .unwrap()
}

fn token(tenant: Uuid, user: Uuid, perms: &[&str]) -> String {
    issue(
        &jwt_config(),
        user,
        tenant,
        vec!["tenant_admin".into()],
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
    token: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(token) = token {
        builder = builder.header("authorization", format!("Bearer {token}"));
    }
    let response = app
        .oneshot(
            builder
                .header("content-type", "application/json")
                .body(
                    body.map(|b| Body::from(b.to_string()))
                        .unwrap_or_else(Body::empty),
                )
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

#[sqlx::test(migrations = "../../migrations")]
async fn reports_exports_are_authorized_and_isolated(db: PgPool) {
    let tenant = seed_tenant(&db, "report-a").await;
    let other = seed_tenant(&db, "report-b").await;
    let admin_user = seed_user(&db, tenant, "admin@report-a.local").await;
    let outsider_user = seed_user(&db, other, "admin@report-b.local").await;
    let admin = token(
        tenant,
        admin_user,
        &[
            "school.dashboard.view",
            "school.reports.view",
            "school.health_records.view",
            "school.health_camps.view",
            "school.medicines.view",
            "school.reports.export",
        ],
    );
    let outsider = token(
        other,
        outsider_user,
        &["school.dashboard.view", "school.reports.export"],
    );

    // Dashboard + reports respond for an authorized tenant with no data.
    for path in [
        "/api/v1/reports/dashboard",
        "/api/v1/reports/institution-types",
        "/api/v1/reports/health-room",
        "/api/v1/reports/health-camps",
        "/api/v1/reports/medicines?from=2026-01-01&to=2026-12-31",
    ] {
        let (status, body) = send(app(db.clone()), "GET", path, Some(&admin), None).await;
        assert_eq!(status, StatusCode::OK, "{path}: {body}");
    }

    // Export job lifecycle.
    let (status, created) = send(
        app(db.clone()),
        "POST",
        "/api/v1/reports/exports",
        Some(&admin),
        Some(json!({ "report_type": "dashboard", "format": "csv" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let export_id = created["data"]["id"].as_str().unwrap().to_string();
    let (status, fetched) = send(
        app(db.clone()),
        "GET",
        &format!("/api/v1/reports/exports/{export_id}"),
        Some(&admin),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{fetched}");
    let (status, unknown_type) = send(
        app(db.clone()),
        "POST",
        "/api/v1/reports/exports",
        Some(&admin),
        Some(json!({ "report_type": "not-a-report" })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{unknown_type}");

    // Isolation: another tenant sees none of my exports.
    let (status, list) = send(
        app(db.clone()),
        "GET",
        "/api/v1/reports/exports",
        Some(&outsider),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(list["data"].as_array().unwrap().len(), 0);

    // The legacy report-builder proxy requires an authenticated caller.
    let (status, _) = send(
        app(db.clone()),
        "GET",
        "/api/v1/reports/presets",
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}
