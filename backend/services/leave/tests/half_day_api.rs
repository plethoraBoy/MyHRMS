//! Database-backed test for half-day leave: a single-day request may count
//! 0.5 working day, must be one calendar day, and is persisted/returned.
//! The employee service is stubbed.

use axum::body::{Body, to_bytes};
use axum::extract::{Path, State};
use axum::http::{Request, StatusCode};
use axum::routing::get;
use axum::{Json, Router};
use chrono::{Datelike, NaiveDate, Weekday};
use hrms_leave::api;
use hrms_security::{JwtConfig, issue};
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

const INTERNAL: &str = "integration-internal-token";

#[derive(Clone)]
struct Stub {
    employee: Uuid,
    manager_user: Uuid,
}

async fn stub_employee_service(stub: Stub) -> String {
    async fn by_user(Path(_user_id): Path<Uuid>, State(state): State<Stub>) -> Json<Value> {
        Json(json!({ "data": { "id": state.employee, "status": "active" } }))
    }
    async fn manager(Path(_id): Path<Uuid>, State(state): State<Stub>) -> Json<Value> {
        Json(
            json!({ "data": { "manager_id": Uuid::nil(), "manager_user_id": state.manager_user } }),
        )
    }
    async fn reports(Path(_id): Path<Uuid>) -> Json<Value> {
        Json(json!({ "data": [] }))
    }
    let app = Router::new()
        .route("/internal/employees/by-user/{user_id}", get(by_user))
        .route("/internal/employees/{id}/manager", get(manager))
        .route("/internal/employees/{id}/reports", get(reports))
        .with_state(stub);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    format!("http://{addr}")
}

fn jwt_config() -> JwtConfig {
    JwtConfig {
        secret: "integration-test-secret-at-least-32b".into(),
        issuer: "hrms-test".into(),
    }
}

fn token(tenant: Uuid, user: Uuid, perms: &[&str]) -> String {
    issue(
        &jwt_config(),
        user,
        tenant,
        vec!["employee".into()],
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
    let response = app
        .oneshot(
            Request::builder()
                .method(method)
                .uri(uri)
                .header("content-type", "application/json")
                .header("authorization", format!("Bearer {token}"))
                .header("idempotency-key", Uuid::new_v4().to_string())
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

/// Next Monday from today: a working day with no seeded holiday.
fn next_working_day() -> NaiveDate {
    let mut day = chrono::Utc::now().date_naive() + chrono::Duration::days(1);
    while matches!(day.weekday(), Weekday::Sat | Weekday::Sun) {
        day += chrono::Duration::days(1);
    }
    day
}

#[sqlx::test(migrations = "../../migrations")]
async fn half_day_leave_is_single_day_only_and_counts_half(db: PgPool) {
    let tenant = Uuid::new_v4();
    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, 'Half Co', 'half-co')")
        .bind(tenant)
        .execute(&db)
        .await
        .unwrap();
    let employee_user = Uuid::new_v4();
    let manager_user = Uuid::new_v4();
    for (id, email) in [
        (employee_user, "half@half-co.local"),
        (manager_user, "mgr@half-co.local"),
    ] {
        sqlx::query(
            "INSERT INTO auth.users (id, tenant_id, email, full_name, password_hash) VALUES ($1,$2,$3,'User','hash')",
        )
        .bind(id)
        .bind(tenant)
        .bind(email)
        .execute(&db)
        .await
        .unwrap();
    }
    let leave_type: Uuid =
        sqlx::query_scalar("SELECT id FROM leave.leave_types WHERE tenant_id IS NULL LIMIT 1")
            .fetch_one(&db)
            .await
            .unwrap();

    let employee = Uuid::new_v4();
    let company_id: Uuid = sqlx::query_scalar(
        "INSERT INTO org.companies (tenant_id, name, country_code) VALUES ($1, 'Half Co', 'IN') RETURNING id",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO emp.employees (id, tenant_id, employee_number, first_name, last_name, joining_date, designation, company_id) \
         VALUES ($1, $2, 'H-1', 'Ada', 'Lovelace', '2026-01-05', 'Engineer', $3)",
    )
    .bind(employee)
    .bind(tenant)
    .bind(company_id)
    .execute(&db)
    .await
    .unwrap();
    let url = stub_employee_service(Stub {
        employee,
        manager_user,
    })
    .await;
    unsafe {
        std::env::set_var("EMPLOYEE_URL", &url);
    }
    let app = || api::router(db.clone(), jwt_config(), INTERNAL.into());
    let applicant = token(
        tenant,
        employee_user,
        &["leave.apply", "leave.view"],
    );
    let day = next_working_day();

    // Half day: 0.5 working day, persisted and returned.
    let (status, created) = send(
        app(),
        "POST",
        "/api/v1/leave/applications",
        &applicant,
        Some(json!({
            "leave_type_id": leave_type,
            "start_date": day,
            "end_date": day,
            "reason": "Medical appointment",
            "half_day": true
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    assert_eq!(created["data"]["days"], "0.50");
    assert_eq!(created["data"]["half_day"], true);
    let request_id = created["data"]["id"].as_str().unwrap().to_string();
    let stored_half: bool =
        sqlx::query_scalar("SELECT half_day FROM leave.leave_requests WHERE id = $1")
            .bind(Uuid::parse_str(&request_id).unwrap())
            .fetch_one(&db)
            .await
            .unwrap();
    assert!(stored_half);

    // A half day spanning more than one calendar day is refused.
    let (status, _) = send(
        app(),
        "POST",
        "/api/v1/leave/applications",
        &applicant,
        Some(json!({
            "leave_type_id": leave_type,
            "start_date": day,
            "end_date": day + chrono::Duration::days(1),
            "reason": "Too long for a half day",
            "half_day": true
        })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    // Omitting half_day keeps the full-day behaviour.
    let mut next_day = day + chrono::Duration::days(1);
    while matches!(next_day.weekday(), Weekday::Sat | Weekday::Sun) {
        next_day += chrono::Duration::days(1);
    }
    let (status, full) = send(
        app(),
        "POST",
        "/api/v1/leave/applications",
        &applicant,
        Some(json!({
            "leave_type_id": leave_type,
            "start_date": next_day,
            "end_date": next_day,
            "reason": "Full day"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{full}");
    assert_eq!(full["data"]["days"], "1.00");
    assert_eq!(full["data"]["half_day"], false);
}
