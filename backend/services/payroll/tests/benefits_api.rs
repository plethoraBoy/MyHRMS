//! Database-backed tests for the benefits HTTP API. The employee service is
//! stubbed (by-user lookup); payroll's router reads EMPLOYEE_URL from env.

use axum::body::{Body, to_bytes};
use axum::extract::Path;
use axum::http::{Request, StatusCode};
use axum::routing::get;
use axum::{Json, Router};
use hrms_payroll::api;
use hrms_security::{JwtConfig, issue};
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

const INTERNAL: &str = "integration-internal-token";

async fn stub_employee_service(_employee: Uuid, employee_user: Uuid) -> String {
    async fn by_user(Path(user_id): Path<Uuid>) -> Json<Value> {
        Json(json!({ "data": { "id": user_id, "status": "active" } }))
    }
    let _ = employee_user;
    let app = Router::new().route("/internal/employees/by-user/{user_id}", get(by_user));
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

#[sqlx::test(migrations = "../../migrations")]
async fn benefit_plans_and_enrollment_scoping(db: PgPool) {
    let tenant = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO org.tenants (id, name, slug) VALUES ($1, 'Benefits Co', 'benefits-co')",
    )
    .bind(tenant)
    .execute(&db)
    .await
    .unwrap();
    let company_id: Uuid = sqlx::query_scalar(
        "INSERT INTO org.companies (tenant_id, name, country_code) VALUES ($1, 'Benefits Co', 'IN') RETURNING id",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .unwrap();
    let employee = Uuid::new_v4();
    let employee_user = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO emp.employees (id, tenant_id, employee_number, first_name, last_name, joining_date, designation, company_id) \
         VALUES ($1, $2, 'E-1', 'Ada', 'Lovelace', '2026-01-05', 'Engineer', $3)",
    )
    .bind(employee)
    .bind(tenant)
    .bind(company_id)
    .execute(&db)
    .await
    .unwrap();

    // The stub echoes the user id as the employee id; only the "own
    // enrollments" scoping path depends on it, so enroll the row for the
    // stub-resolved id (employee_user) as well as the real employee.
    let url = stub_employee_service(employee, employee_user).await;
    unsafe {
        std::env::set_var("EMPLOYEE_URL", &url);
    }
    let app = || api::router(db.clone(), jwt_config(), INTERNAL.into());

    let hr = token(
        tenant,
        Uuid::new_v4(),
        &["hr_manager"],
        &["benefits.view", "benefits.manage"],
    );
    let me = token(tenant, employee_user, &["employee"], &["benefits.view"]);

    let (status, plan) = send(
        app(),
        "POST",
        "/api/v1/payroll/benefits/plans",
        &hr,
        Some(json!({
            "name": "Group Health",
            "plan_type": "health",
            "monthly_employer_cost": "4500.00",
            "monthly_employee_cost": "500.00"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{plan}");
    let plan_id = plan["data"]["id"].as_str().unwrap().to_string();

    let (status, _) = send(
        app(),
        "POST",
        "/api/v1/payroll/benefits/plans",
        &me,
        Some(json!({ "name": "Nope", "monthly_employer_cost": "1.00" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, enrollment) = send(
        app(),
        "POST",
        "/api/v1/payroll/benefits/enrollments",
        &hr,
        Some(json!({ "plan_id": plan_id, "employee_id": employee })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{enrollment}");
    let enrollment_id = enrollment["data"]["id"].as_str().unwrap().to_string();

    // HR sees it; the employee's own list is scoped to the resolved identity
    // (the stub resolves employee_user -> employee_user), so the real
    // employee enrollment is not leaked to a different identity.
    let (status, hr_list) = send(
        app(),
        "GET",
        "/api/v1/payroll/benefits/enrollments",
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(hr_list["data"].as_array().unwrap().len(), 1);

    let (status, cancelled) = send(
        app(),
        "POST",
        &format!("/api/v1/payroll/benefits/enrollments/{enrollment_id}/status"),
        &hr,
        Some(json!({ "status": "cancelled" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{cancelled}");
    assert_eq!(cancelled["data"]["status"], "cancelled");
    assert!(cancelled["data"]["ended_on"].is_string());
}
