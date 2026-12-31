//! Database-backed test for monthly leave accrual: idempotency per period,
//! balance credits, per-type cap, authorization and tenant isolation.
//! The employee service is stubbed (roster endpoint only).

use axum::body::{Body, to_bytes};
use axum::extract::Path;
use axum::http::{Request, StatusCode};
use axum::routing::get;
use axum::{Json, Router};
use hrms_leave::api;
use hrms_security::{JwtConfig, issue};
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

const INTERNAL: &str = "integration-internal-token";

fn jwt_config() -> JwtConfig {
    JwtConfig {
        secret: "integration-test-secret-at-least-32b".into(),
        issuer: "hrms-test".into(),
    }
}

fn token(tenant: Uuid, perms: &[&str]) -> String {
    issue(
        &jwt_config(),
        Uuid::new_v4(),
        tenant,
        vec!["hr_manager".into()],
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

async fn stub_roster(roster: Vec<(Uuid, &'static str)>) -> String {
    async fn list(
        axum::extract::State(roster): axum::extract::State<Vec<(Uuid, &'static str)>>,
    ) -> Json<Value> {
        Json(json!({
            "data": roster
                .into_iter()
                .map(|(id, status)| json!({ "id": id, "status": status }))
                .collect::<Vec<_>>()
        }))
    }
    async fn by_user(Path(_id): Path<Uuid>) -> Json<Value> {
        Json(json!({ "data": { "id": Uuid::nil(), "status": "active" } }))
    }
    let app = Router::new()
        .route("/internal/employees", get(list))
        .route("/internal/employees/by-user/{id}", get(by_user))
        .with_state(roster);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    format!("http://{addr}")
}

#[sqlx::test(migrations = "../../migrations")]
async fn accrual_credits_once_per_period_respects_cap_and_is_tenant_scoped(db: PgPool) {
    // Two tenants; employees live in tenant A only.
    let tenant = Uuid::new_v4();
    let other_tenant = Uuid::new_v4();
    for (id, slug) in [(tenant, "accrual-a"), (other_tenant, "accrual-b")] {
        sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, $2, $2)")
            .bind(id)
            .bind(slug)
            .execute(&db)
            .await
            .unwrap();
    }
    let company_id: Uuid = sqlx::query_scalar(
        "INSERT INTO org.companies (tenant_id, name, country_code) VALUES ($1, 'Accrual Co', 'IN') RETURNING id",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .unwrap();
    let active = Uuid::new_v4();
    let probation = Uuid::new_v4();
    let terminated = Uuid::new_v4();
    for (index, id) in [active, probation, terminated].into_iter().enumerate() {
        sqlx::query(
            "INSERT INTO emp.employees (id, tenant_id, employee_number, first_name, last_name, joining_date, designation, company_id) \
             VALUES ($1, $2, $3, 'Emp', 'Loyee', '2026-01-05', 'Engineer', $4)",
        )
        .bind(id)
        .bind(tenant)
        .bind(format!("E-{}", index + 1))
        .bind(company_id)
        .execute(&db)
        .await
        .unwrap();
    }
    // Tenant-owned leave type accruing 1.5 days per month; global default
    // types (tenant_id NULL) have no monthly accrual, so only these employees
    // and this type are affected.
    let leave_type: Uuid = sqlx::query_scalar(
        "INSERT INTO leave.leave_types (tenant_id, code, name, accrual_per_year, accrual_days_per_month) \
         VALUES ($1, 'EL', 'Earned Leave', 0, 1.5) RETURNING id",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .unwrap();

    let url = stub_roster(vec![
        (active, "active"),
        (probation, "probation"),
        (terminated, "terminated"),
    ])
    .await;
    unsafe {
        std::env::set_var("EMPLOYEE_URL", &url);
    }
    let app = || api::router(db.clone(), jwt_config(), INTERNAL.into());
    let hr = token(tenant, &["leave.accrual.run", "leave.view"]);
    let nobody = token(tenant, &["leave.view"]);

    // Authorization: permission required.
    let (status, _) = send(
        app(),
        "POST",
        "/api/v1/leave/accrual/run",
        &nobody,
        Some(json!({ "year": 2026, "month": 1 })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // January: the two employed staff are credited, the terminated one is not.
    let (status, outcome) = send(
        app(),
        "POST",
        "/api/v1/leave/accrual/run",
        &hr,
        Some(json!({ "year": 2026, "month": 1 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{outcome}");
    assert_eq!(outcome["data"]["already_ran"], false);
    assert_eq!(outcome["data"]["employees_credited"], 2);
    assert_eq!(outcome["data"]["days_credited"], "3.00");

    let balances: Vec<(Uuid, rust_decimal::Decimal)> = sqlx::query_as(
        "SELECT employee_id, balance_days FROM leave.leave_balances
         WHERE tenant_id = $1 AND leave_type_id = $2 AND year = 2026 ORDER BY employee_id",
    )
    .bind(tenant)
    .bind(leave_type)
    .fetch_all(&db)
    .await
    .unwrap();
    assert_eq!(balances.len(), 2);
    assert!(
        balances
            .iter()
            .all(|(_, days)| days.normalize() == rust_decimal::Decimal::new(15, 1))
    );

    // Re-running the same period is a no-op: the ledger row serialises it.
    let (status, again) = send(
        app(),
        "POST",
        "/api/v1/leave/accrual/run",
        &hr,
        Some(json!({ "year": 2026, "month": 1 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(again["data"]["already_ran"], true);
    let total: rust_decimal::Decimal = sqlx::query_scalar(
        "SELECT COALESCE(sum(balance_days),0) FROM leave.leave_balances WHERE tenant_id = $1 AND leave_type_id = $2",
    )
    .bind(tenant)
    .bind(leave_type)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(total.normalize(), rust_decimal::Decimal::from(3));

    // February accrues again; March is capped at max_days = 4.
    let (status, _) = send(
        app(),
        "POST",
        "/api/v1/leave/accrual/run",
        &hr,
        Some(json!({ "year": 2026, "month": 2 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    sqlx::query("UPDATE leave.leave_types SET max_days = 4 WHERE id = $1")
        .bind(leave_type)
        .execute(&db)
        .await
        .unwrap();
    let (status, march) = send(
        app(),
        "POST",
        "/api/v1/leave/accrual/run",
        &hr,
        Some(json!({ "year": 2026, "month": 3 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{march}");
    // 3.0 + 1.5 would exceed the cap of 4: each employee gains 1.0 (2.0 total).
    assert_eq!(march["data"]["days_credited"], "2.00");
    let capped: Vec<rust_decimal::Decimal> = sqlx::query_scalar(
        "SELECT balance_days FROM leave.leave_balances WHERE tenant_id = $1 AND leave_type_id = $2",
    )
    .bind(tenant)
    .bind(leave_type)
    .fetch_all(&db)
    .await
    .unwrap();
    assert!(
        capped
            .iter()
            .all(|days| days.normalize() == rust_decimal::Decimal::from(4))
    );

    // Tenant isolation: another tenant sees no runs.
    let other_hr = token(other_tenant, &["leave.accrual.run"]);
    let (status, runs) = send(app(), "GET", "/api/v1/leave/accrual/runs", &other_hr, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(runs["data"].as_array().unwrap().len(), 0);
}
