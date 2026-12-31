//! Database-backed tests for year-end leave expiry: the carry-forward cap
//! rule, NULL cap expiring everything, idempotency per expired year, tenant
//! isolation, and the January accrual trigger. The employee service is
//! stubbed (roster endpoint only) where accrual runs.

use axum::body::{Body, to_bytes};
use axum::extract::Path;
use axum::http::{Request, StatusCode};
use axum::routing::get;
use axum::{Json, Router};
use hrms_leave::api;
use hrms_security::{JwtConfig, issue};
use rust_decimal::Decimal;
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

/// JSON decimals are serialised as strings; compare them as decimals.
fn dec(value: &Value) -> Decimal {
    value
        .as_str()
        .unwrap_or_else(|| panic!("expected a decimal string, got {value}"))
        .parse()
        .unwrap()
}

async fn tenant_with_company(db: &PgPool, slug: &str) -> (Uuid, Uuid) {
    let tenant = Uuid::new_v4();
    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, $2, $2)")
        .bind(tenant)
        .bind(slug)
        .execute(db)
        .await
        .unwrap();
    let company: Uuid = sqlx::query_scalar(
        "INSERT INTO org.companies (tenant_id, name, country_code) VALUES ($1, $2, 'IN') RETURNING id",
    )
    .bind(tenant)
    .bind(format!("{slug} Co"))
    .fetch_one(db)
    .await
    .unwrap();
    (tenant, company)
}

async fn employee(db: &PgPool, tenant: Uuid, company: Uuid, number: &str) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO emp.employees (id, tenant_id, employee_number, first_name, last_name, joining_date, designation, company_id) \
         VALUES ($1, $2, $3, 'Emp', 'Loyee', '2024-01-05', 'Engineer', $4)",
    )
    .bind(id)
    .bind(tenant)
    .bind(number)
    .bind(company)
    .execute(db)
    .await
    .unwrap();
    id
}

async fn leave_type(
    db: &PgPool,
    tenant: Uuid,
    code: &str,
    carry_forward_max: Option<Decimal>,
    monthly_accrual: Option<Decimal>,
) -> Uuid {
    sqlx::query_scalar(
        "INSERT INTO leave.leave_types (tenant_id, code, name, accrual_per_year, carry_forward_max_days, accrual_days_per_month) \
         VALUES ($1, $2, $2, 0, $3, $4) RETURNING id",
    )
    .bind(tenant)
    .bind(code)
    .bind(carry_forward_max)
    .bind(monthly_accrual)
    .fetch_one(db)
    .await
    .unwrap()
}

async fn set_balance(
    db: &PgPool,
    tenant: Uuid,
    employee: Uuid,
    leave_type: Uuid,
    year: i32,
    days: Decimal,
) {
    sqlx::query(
        "INSERT INTO leave.leave_balances (tenant_id, employee_id, leave_type_id, year, balance_days) \
         VALUES ($1, $2, $3, $4, $5)",
    )
    .bind(tenant)
    .bind(employee)
    .bind(leave_type)
    .bind(year)
    .bind(days)
    .execute(db)
    .await
    .unwrap();
}

async fn balance(
    db: &PgPool,
    tenant: Uuid,
    employee: Uuid,
    leave_type: Uuid,
    year: i32,
) -> Decimal {
    sqlx::query_scalar(
        "SELECT balance_days FROM leave.leave_balances \
         WHERE tenant_id = $1 AND employee_id = $2 AND leave_type_id = $3 AND year = $4",
    )
    .bind(tenant)
    .bind(employee)
    .bind(leave_type)
    .bind(year)
    .fetch_one(db)
    .await
    .unwrap()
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
async fn expiry_caps_nulls_is_idempotent_and_tenant_scoped(db: PgPool) {
    let (tenant, company) = tenant_with_company(&db, "expiry-a").await;
    let (other_tenant, other_company) = tenant_with_company(&db, "expiry-b").await;
    let staff = employee(&db, tenant, company, "E-1").await;
    let other_staff = employee(&db, other_tenant, other_company, "E-1").await;

    let capped = leave_type(&db, tenant, "CAP", Some(Decimal::from(5)), None).await;
    let uncapped = leave_type(&db, tenant, "NOCAP", None, None).await;
    let other_capped = leave_type(&db, other_tenant, "CAP", Some(Decimal::from(5)), None).await;

    // Previous-year remainders, one current-year row that must not move, and
    // another tenant's balance that must not be visible.
    set_balance(&db, tenant, staff, capped, 2025, Decimal::from(9)).await;
    set_balance(&db, tenant, staff, uncapped, 2025, Decimal::from(7)).await;
    set_balance(&db, tenant, staff, capped, 2026, Decimal::from(4)).await;
    set_balance(
        &db,
        other_tenant,
        other_staff,
        other_capped,
        2025,
        Decimal::from(9),
    )
    .await;

    let app = || api::router(db.clone(), jwt_config(), INTERNAL.into());
    let hr = token(tenant, &["leave.accrual.run"]);
    let nobody = token(tenant, &["leave.view"]);

    // Authorization: leave.accrual.run is required.
    let (status, _) = send(
        app(),
        "POST",
        "/api/v1/leave/accrual/expire",
        &nobody,
        Some(json!({ "year": 2026 })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // The expired year must be a real balance year.
    let (status, invalid) = send(
        app(),
        "POST",
        "/api/v1/leave/accrual/expire",
        &hr,
        Some(json!({ "year": 2000 })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(invalid["error"]["code"], "VALIDATION_ERROR");

    // First run: the capped type keeps 5 of 9, the uncapped type keeps nothing.
    let (status, first) = send(
        app(),
        "POST",
        "/api/v1/leave/accrual/expire",
        &hr,
        Some(json!({ "year": 2026 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{first}");
    assert_eq!(first["data"]["already_ran"], false);
    assert_eq!(first["data"]["expired_year"], 2025);
    assert_eq!(first["data"]["balances_expired"], 2);
    assert_eq!(dec(&first["data"]["days_expired"]), Decimal::from(11));

    assert_eq!(
        balance(&db, tenant, staff, capped, 2025).await,
        Decimal::from(5)
    );
    assert_eq!(
        balance(&db, tenant, staff, uncapped, 2025).await,
        Decimal::ZERO
    );
    // Current year untouched; other tenant untouched.
    assert_eq!(
        balance(&db, tenant, staff, capped, 2026).await,
        Decimal::from(4)
    );
    assert_eq!(
        balance(&db, other_tenant, other_staff, other_capped, 2025).await,
        Decimal::from(9)
    );

    // Idempotent: even after the old row changes, the ledger blocks a rerun.
    sqlx::query(
        "UPDATE leave.leave_balances SET balance_days = 6 \
         WHERE tenant_id = $1 AND employee_id = $2 AND leave_type_id = $3 AND year = 2025",
    )
    .bind(tenant)
    .bind(staff)
    .bind(capped)
    .execute(&db)
    .await
    .unwrap();
    let (status, again) = send(
        app(),
        "POST",
        "/api/v1/leave/accrual/expire",
        &hr,
        Some(json!({ "year": 2026 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(again["data"]["already_ran"], true);
    assert_eq!(again["data"]["balances_expired"], 0);
    assert_eq!(
        balance(&db, tenant, staff, capped, 2025).await,
        Decimal::from(6)
    );

    // The other tenant's own run only touches its rows.
    let other_hr = token(other_tenant, &["leave.accrual.run"]);
    let (status, other) = send(
        app(),
        "POST",
        "/api/v1/leave/accrual/expire",
        &other_hr,
        Some(json!({ "year": 2026 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{other}");
    assert_eq!(other["data"]["already_ran"], false);
    assert_eq!(
        balance(&db, other_tenant, other_staff, other_capped, 2025).await,
        Decimal::from(5)
    );
    assert_eq!(
        balance(&db, tenant, staff, capped, 2025).await,
        Decimal::from(6)
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn january_accrual_triggers_expiry_once(db: PgPool) {
    let (tenant, company) = tenant_with_company(&db, "expiry-accrual").await;
    let staff = employee(&db, tenant, company, "E-1").await;
    let leave_type = leave_type(
        &db,
        tenant,
        "EL",
        Some(Decimal::from(5)),
        Some(Decimal::from(1)),
    )
    .await;
    set_balance(&db, tenant, staff, leave_type, 2025, Decimal::from(9)).await;

    let url = stub_roster(vec![(staff, "active")]).await;
    unsafe {
        std::env::set_var("EMPLOYEE_URL", &url);
    }
    let app = || api::router(db.clone(), jwt_config(), INTERNAL.into());
    let hr = token(tenant, &["leave.accrual.run"]);

    // January of 2026: accrual credits 1 day and closes 2025 (9 -> cap 5).
    let (status, first) = send(
        app(),
        "POST",
        "/api/v1/leave/accrual/run",
        &hr,
        Some(json!({ "year": 2026, "month": 1 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{first}");
    assert_eq!(first["data"]["already_ran"], false);
    assert_eq!(first["data"]["expiry"]["expired_year"], 2025);
    assert_eq!(first["data"]["expiry"]["already_ran"], false);
    assert_eq!(first["data"]["expiry"]["balances_expired"], 1);
    assert_eq!(
        dec(&first["data"]["expiry"]["days_expired"]),
        Decimal::from(4)
    );
    assert_eq!(
        balance(&db, tenant, staff, leave_type, 2025).await,
        Decimal::from(5)
    );
    assert_eq!(
        balance(&db, tenant, staff, leave_type, 2026).await,
        Decimal::from(1)
    );

    // Re-running the period does not accrue or expire a second time.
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
    assert_eq!(again["data"]["expiry"]["already_ran"], true);
    assert_eq!(
        balance(&db, tenant, staff, leave_type, 2025).await,
        Decimal::from(5)
    );
}
