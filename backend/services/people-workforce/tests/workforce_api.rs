//! Database-backed API tests for the people-workforce deployable (workforce
//! planning). Re-homed from the organization suite when the workforce module
//! was extracted.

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
    hrms_people_workforce::api_router(db, jwt_config(), "integration-internal-token".into())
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

#[sqlx::test(migrations = "../../migrations")]
async fn workforce_positions_count_filled_and_contractors(db: PgPool) {
    let tenant = seed_tenant(&db, "workforce-co").await;
    let admin = token(
        tenant,
        &["tenant_admin"],
        &["workforce.view", "workforce.manage", "organization.manage"],
    );
    let company_id: Uuid = sqlx::query_scalar(
        "INSERT INTO org.companies (tenant_id, name, country_code) VALUES ($1, 'WF Co', 'IN') RETURNING id",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .unwrap();

    sqlx::query(
        "INSERT INTO emp.employees (tenant_id, employee_number, first_name, last_name, joining_date, designation, company_id) \
         VALUES ($1, 'E-9', 'Grace', 'Hopper', '2026-01-05', 'Engineer', $2)",
    )
    .bind(tenant)
    .bind(company_id)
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
