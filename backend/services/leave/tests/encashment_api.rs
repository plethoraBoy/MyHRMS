//! Database-backed test for leave encashment: the balance is debited exactly
//! once, insufficient balances are rejected, a retry with the same
//! Idempotency-Key replays the recorded response, and non-elevated reads are
//! limited to the caller's own employee id.
//! The employee service is stubbed (by-user lookup only).

use axum::body::{Body, to_bytes};
use axum::extract::{Path, State};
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

#[derive(Clone)]
struct Stub {
    employee: Uuid,
}

async fn stub_employee_service(stub: Stub) -> String {
    async fn by_user(Path(_user_id): Path<Uuid>, State(state): State<Stub>) -> Json<Value> {
        Json(json!({ "data": { "id": state.employee, "status": "active" } }))
    }
    async fn by_id(
        Path(id): Path<Uuid>,
        State(state): State<Stub>,
    ) -> Result<Json<Value>, StatusCode> {
        if id == state.employee {
            Ok(Json(
                json!({ "data": { "id": state.employee, "status": "active" } }),
            ))
        } else {
            Err(StatusCode::NOT_FOUND)
        }
    }
    let app = Router::new()
        .route("/internal/employees/by-user/{user_id}", get(by_user))
        .route("/internal/employees/{id}", get(by_id))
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
    key: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder()
        .method(method)
        .uri(uri)
        .header("content-type", "application/json")
        .header("authorization", format!("Bearer {token}"));
    if let Some(key) = key {
        builder = builder.header("idempotency-key", key);
    }
    let response = app
        .oneshot(
            builder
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

#[sqlx::test(migrations = "../../migrations")]
async fn encashment_debits_once_replays_rejects_overspend_and_scopes_reads(db: PgPool) {
    let tenant = Uuid::new_v4();
    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, 'Encash Co', 'encash-co')")
        .bind(tenant)
        .execute(&db)
        .await
        .unwrap();
    let company_id: Uuid = sqlx::query_scalar(
        "INSERT INTO org.companies (tenant_id, name, country_code) VALUES ($1, 'Encash Co', 'IN') RETURNING id",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .unwrap();
    let alice = Uuid::new_v4();
    let bob = Uuid::new_v4();
    for (index, id) in [alice, bob].into_iter().enumerate() {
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
    let leave_type: Uuid = sqlx::query_scalar(
        "INSERT INTO leave.leave_types (tenant_id, code, name, accrual_per_year) \
         VALUES ($1, 'EL', 'Earned Leave', 18) RETURNING id",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .unwrap();
    set_balance(&db, tenant, alice, leave_type, 2026, Decimal::from(10)).await;
    set_balance(&db, tenant, bob, leave_type, 2026, Decimal::from(4)).await;

    let alice_user = Uuid::new_v4();
    let url = stub_employee_service(Stub { employee: alice }).await;
    unsafe {
        std::env::set_var("EMPLOYEE_URL", &url);
    }
    let app = || api::router(db.clone(), jwt_config(), INTERNAL.into());
    let hr = token(
        tenant,
        Uuid::new_v4(),
        &["hr_manager"],
        &["leave.balance.adjust", "leave.view"],
    );
    let alice_token = token(tenant, alice_user, &["employee"], &["leave.view"]);
    let request = json!({
        "employee_id": alice,
        "leave_type_id": leave_type,
        "year": 2026,
        "days": "3",
        "amount_per_day": "100.50",
        "payroll_reference": "PAY-2026-001",
        "notes": "Annual encashment"
    });

    // Authorization: the HR adjustment permission is required.
    let (status, _) = send(
        app(),
        "POST",
        "/api/v1/leave/encashments",
        &alice_token,
        Some("encash-forbidden"),
        Some(request.clone()),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Idempotency-Key is mandatory.
    let (status, missing_key) = send(
        app(),
        "POST",
        "/api/v1/leave/encashments",
        &hr,
        None,
        Some(request.clone()),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(missing_key["error"]["code"], "VALIDATION_ERROR");

    // Payout: 3 of 10 days are encashed at 100.50 per day.
    let (status, first) = send(
        app(),
        "POST",
        "/api/v1/leave/encashments",
        &hr,
        Some("encash-key-1"),
        Some(request.clone()),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{first}");
    let encashment_id = Uuid::parse_str(first["data"]["id"].as_str().unwrap()).unwrap();
    assert_eq!(dec(&first["data"]["days"]), Decimal::from(3));
    assert_eq!(dec(&first["data"]["amount"]), Decimal::new(3015, 1));
    assert_eq!(dec(&first["data"]["balance_days"]), Decimal::from(7));
    assert_eq!(
        balance(&db, tenant, alice, leave_type, 2026).await,
        Decimal::new(700, 2)
    );
    let events: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM shared.outbox_events WHERE tenant_id = $1 AND aggregate_id = $2 \
         AND event_type = 'leave.balance_encashed'",
    )
    .bind(tenant)
    .bind(encashment_id)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(events, 1);

    // The same Idempotency-Key replays the recorded response: no second debit.
    let (status, replay) = send(
        app(),
        "POST",
        "/api/v1/leave/encashments",
        &hr,
        Some("encash-key-1"),
        Some(request),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(replay["data"]["id"], first["data"]["id"]);
    assert_eq!(dec(&replay["data"]["balance_days"]), Decimal::from(7));

    // More days than the remaining balance: rejected, nothing debited.
    let (status, overspend) = send(
        app(),
        "POST",
        "/api/v1/leave/encashments",
        &hr,
        Some("encash-key-2"),
        Some(json!({
            "employee_id": alice,
            "leave_type_id": leave_type,
            "year": 2026,
            "days": "100"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(overspend["error"]["code"], "CONFLICT");
    assert_eq!(
        balance(&db, tenant, alice, leave_type, 2026).await,
        Decimal::new(700, 2)
    );
    let recorded: i64 =
        sqlx::query_scalar("SELECT count(*) FROM leave.encashments WHERE tenant_id = $1")
            .bind(tenant)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(recorded, 1);

    // Reads: a non-elevated caller may only ask for their own employee id.
    let (status, _) = send(
        app(),
        "GET",
        &format!("/api/v1/leave/encashments?employee_id={bob}"),
        &alice_token,
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    for uri in [
        format!("/api/v1/leave/encashments?employee_id={alice}"),
        "/api/v1/leave/encashments".to_string(),
    ] {
        let (status, own) = send(app(), "GET", &uri, &alice_token, None, None).await;
        assert_eq!(status, StatusCode::OK, "{own}");
        assert_eq!(own["data"].as_array().unwrap().len(), 1);
        assert_eq!(own["data"][0]["id"], first["data"]["id"]);
    }

    // Elevated roles see every encashment of the tenant, filtered by year.
    let (status, all) = send(
        app(),
        "GET",
        "/api/v1/leave/encashments?year=2026",
        &hr,
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(all["data"].as_array().unwrap().len(), 1);
    let (status, empty) = send(
        app(),
        "GET",
        "/api/v1/leave/encashments?year=2025",
        &hr,
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(empty["data"].as_array().unwrap().len(), 0);
}

#[sqlx::test(migrations = "../../migrations")]
async fn encashment_rejects_cross_tenant_or_missing_employee_without_mutation(db: PgPool) {
    let tenant = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO org.tenants (id, name, slug) VALUES ($1, 'Encash Guard Co', 'encash-guard-co')",
    )
    .bind(tenant)
    .execute(&db)
    .await
    .unwrap();
    let company_id: Uuid = sqlx::query_scalar(
        "INSERT INTO org.companies (tenant_id, name, country_code) VALUES ($1, 'Encash Guard Co', 'IN') RETURNING id",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .unwrap();
    let alice = Uuid::new_v4();
    let outsider = Uuid::new_v4();
    for (index, id) in [alice, outsider].into_iter().enumerate() {
        sqlx::query(
            "INSERT INTO emp.employees (id, tenant_id, employee_number, first_name, last_name, joining_date, designation, company_id) \
             VALUES ($1, $2, $3, 'Emp', 'Loyee', '2026-01-05', 'Engineer', $4)",
        )
        .bind(id)
        .bind(tenant)
        .bind(format!("EG-{}", index + 1))
        .bind(company_id)
        .execute(&db)
        .await
        .unwrap();
    }
    let leave_type: Uuid = sqlx::query_scalar(
        "INSERT INTO leave.leave_types (tenant_id, code, name, accrual_per_year) \
         VALUES ($1, 'EL', 'Earned Leave', 18) RETURNING id",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .unwrap();
    // Balance exists for outsider; a valid encashment would debit it.
    set_balance(&db, tenant, outsider, leave_type, 2026, Decimal::from(10)).await;

    let url = stub_employee_service(Stub { employee: alice }).await;
    unsafe {
        std::env::set_var("EMPLOYEE_URL", &url);
    }
    let app = || api::router(db.clone(), jwt_config(), INTERNAL.into());
    let hr = token(
        tenant,
        Uuid::new_v4(),
        &["hr_manager"],
        &["leave.balance.adjust", "leave.view"],
    );

    // Cross-tenant / not owned by this tenant's employee directory: stub returns 404.
    let (status, body) = send(
        app(),
        "POST",
        "/api/v1/leave/encashments",
        &hr,
        Some("encash-outsider"),
        Some(json!({
            "employee_id": outsider,
            "leave_type_id": leave_type,
            "year": 2026,
            "days": "2"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");

    // Non-existent employee id.
    let (status, body) = send(
        app(),
        "POST",
        "/api/v1/leave/encashments",
        &hr,
        Some("encash-missing"),
        Some(json!({
            "employee_id": Uuid::new_v4(),
            "leave_type_id": leave_type,
            "year": 2026,
            "days": "2"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");

    // No mutation: balance untouched, no encashment rows recorded.
    assert_eq!(
        balance(&db, tenant, outsider, leave_type, 2026).await,
        Decimal::from(10)
    );
    let recorded: i64 =
        sqlx::query_scalar("SELECT count(*) FROM leave.encashments WHERE tenant_id = $1")
            .bind(tenant)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(recorded, 0);
}
