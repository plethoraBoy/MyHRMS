//! Database-backed tests for the statutory preview endpoint: authorization,
//! tenant-scoped overrides from `payroll.statutory_settings`, the preview-only
//! contract and input validation.

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode};
use hrms_payroll::api;
use hrms_security::{JwtConfig, issue};
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

const INTERNAL: &str = "integration-internal-token";
const PREVIEW: &str = "/api/v1/payroll/statutory/preview";

fn jwt_config() -> JwtConfig {
    JwtConfig {
        secret: "integration-test-secret-at-least-32b".into(),
        issuer: "hrms-test".into(),
    }
}

fn token(tenant: Uuid, user: Uuid, roles: &[&str], perms: &[&str]) -> String {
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
    let response = app
        .oneshot(
            Request::builder()
                .method(method)
                .uri(uri)
                .header("content-type", "application/json")
                .header("authorization", format!("Bearer {token}"))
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

async fn seed_tenant(db: &PgPool, slug: &str) -> Uuid {
    let tenant = Uuid::new_v4();
    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, $2, $3)")
        .bind(tenant)
        .bind(slug)
        .bind(slug)
        .execute(db)
        .await
        .unwrap();
    tenant
}

#[sqlx::test(migrations = "../../migrations")]
async fn statutory_preview_requires_permission_and_scopes_overrides(db: PgPool) {
    let tenant_with_override = seed_tenant(&db, "statutory-a").await;
    let tenant_without_override = seed_tenant(&db, "statutory-b").await;

    // Only tenant A has a ceiling override; tenant B must keep the default.
    sqlx::query(
        r#"INSERT INTO payroll.statutory_settings
           (tenant_id, country_code, key, value, effective_from)
           VALUES ($1, 'IN', 'epf_wage_ceiling', 20000, '2020-01-01')"#,
    )
    .bind(tenant_with_override)
    .execute(&db)
    .await
    .unwrap();
    // Unknown keys and expired rows are tolerated / ignored.
    sqlx::query(
        r#"INSERT INTO payroll.statutory_settings
           (tenant_id, country_code, key, value, effective_from, effective_to)
           VALUES ($1, 'IN', 'some_future_rule', 42.5, '2020-01-01', NULL),
                  ($1, 'IN', 'esi_gross_threshold', 99999, '2000-01-01', '2000-12-31')"#,
    )
    .bind(tenant_with_override)
    .execute(&db)
    .await
    .unwrap();

    let app = || api::router(db.clone(), jwt_config(), INTERNAL.into());
    let viewer_a = token(
        tenant_with_override,
        Uuid::new_v4(),
        &["hr_manager"],
        &["payroll.view"],
    );
    let viewer_b = token(
        tenant_without_override,
        Uuid::new_v4(),
        &["hr_manager"],
        &["payroll.view"],
    );
    let no_permission = token(tenant_with_override, Uuid::new_v4(), &["employee"], &[]);
    let body = || Some(json!({ "gross": "30000.00", "basic": "25000.00" }));

    // No token at all: authentication is required.
    let (status, _) = send(app(), "POST", PREVIEW, "", body()).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // Authenticated but without payroll.view: forbidden.
    let (status, _) = send(app(), "POST", PREVIEW, &no_permission, body()).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Tenant A sees its own override (basic 25,000 capped at 20,000).
    let (status, preview) = send(app(), "POST", PREVIEW, &viewer_a, body()).await;
    assert_eq!(status, StatusCode::OK, "{preview}");
    assert_eq!(preview["data"]["rules_version"], "india-2026.1");
    assert_eq!(preview["data"]["epf"]["wage_base"], "20000.00");
    // The expired row is not applied, so the default ESI threshold is used.
    assert_eq!(preview["data"]["esi"]["applicable"], false);
    let disclaimer = preview["data"]["disclaimer"].as_str().unwrap();
    assert!(
        disclaimer.contains("not a statutory filing"),
        "{disclaimer}"
    );

    // Tenant B sees the defaults (basic 25,000 capped at 15,000), proving the
    // overrides are tenant-scoped.
    let (status, preview) = send(app(), "POST", PREVIEW, &viewer_b, body()).await;
    assert_eq!(status, StatusCode::OK, "{preview}");
    assert_eq!(preview["data"]["epf"]["wage_base"], "15000.00");

    // Negative amounts are rejected before any calculation.
    let (status, _) = send(
        app(),
        "POST",
        PREVIEW,
        &viewer_a,
        Some(json!({ "gross": "-1.00" })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = send(
        app(),
        "POST",
        PREVIEW,
        &viewer_a,
        Some(json!({ "gross": "1000.00", "basic": "-1.00" })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

#[sqlx::test(migrations = "../../migrations")]
async fn statutory_preview_defaults_without_any_settings(db: PgPool) {
    let tenant = seed_tenant(&db, "statutory-defaults").await;
    let viewer = token(tenant, Uuid::new_v4(), &["employee"], &["payroll.view"]);
    let app = api::router(db.clone(), jwt_config(), INTERNAL.into());
    let (status, preview) = send(
        app,
        "POST",
        PREVIEW,
        &viewer,
        Some(json!({ "gross": "10000.00" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{preview}");
    // Basic omitted: the whole gross is the EPF wage base below the ceiling.
    assert_eq!(preview["data"]["basic"], "10000.00");
    assert_eq!(preview["data"]["epf"]["employee"], "1200.00");
    assert_eq!(preview["data"]["esi"]["applicable"], true);
    assert_eq!(preview["data"]["esi"]["employee"], "75.00");
    assert_eq!(preview["data"]["esi"]["employer"], "325.00");
    assert_eq!(preview["data"]["professional_tax"], "0.00");
}
