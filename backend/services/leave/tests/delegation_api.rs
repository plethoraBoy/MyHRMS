//! Database-backed test for leave approval delegation. The employee service
//! is stubbed; the leave router reads EMPLOYEE_URL from env, and decisions
//! require an idempotency key header.

use axum::body::{Body, to_bytes};
use axum::extract::{Path, State};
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

#[sqlx::test(migrations = "../../migrations")]
async fn delegate_can_approve_only_within_window(db: PgPool) {
    let tenant = Uuid::new_v4();
    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, 'Leave Co', 'leave-co')")
        .bind(tenant)
        .execute(&db)
        .await
        .unwrap();
    let employee_user = Uuid::new_v4();
    let manager_user = Uuid::new_v4();
    let delegate_user = Uuid::new_v4();
    for (id, email) in [
        (employee_user, "emp@leave-co.local"),
        (manager_user, "mgr@leave-co.local"),
        (delegate_user, "del@leave-co.local"),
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
        "INSERT INTO org.companies (tenant_id, name, country_code) VALUES ($1, 'Leave Co', 'IN') RETURNING id",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .unwrap();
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
        &["employee"],
        &["leave.apply", "leave.view"],
    );
    let manager = token(
        tenant,
        manager_user,
        &["manager"],
        &["leave.approve", "leave.view"],
    );
    let delegate = token(
        tenant,
        delegate_user,
        &["manager"],
        &["leave.approve", "leave.view"],
    );

    let apply = |app: Router, start: &'static str, end: &'static str| {
        let applicant = applicant.clone();
        async move {
            send(
                app,
                "POST",
                "/api/v1/leave/applications",
                &applicant,
                Some(json!({
                    "leave_type_id": leave_type,
                    "start_date": start,
                    "end_date": end,
                    "reason": "Family trip"
                })),
            )
            .await
        }
    };

    let (status, first) = apply(app(), "2026-12-21", "2026-12-22").await;
    assert_eq!(status, StatusCode::CREATED, "{first}");
    let first_id = first["data"]["id"].as_str().unwrap().to_string();

    // Without delegation the delegate cannot decide.
    let (status, _) = send(
        app(),
        "POST",
        &format!("/api/v1/leave/applications/{first_id}/decision"),
        &delegate,
        Some(json!({ "decision": "approve" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Manager delegates for a window covering today; delegate can approve.
    let today = chrono::Utc::now().date_naive();
    let (status, delegation) = send(
        app(),
        "POST",
        "/api/v1/leave/delegations",
        &manager,
        Some(json!({
            "delegate_user_id": delegate_user,
            "starts_on": today.to_string(),
            "ends_on": today.to_string(),
            "reason": "On leave"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{delegation}");
    let delegation_id = delegation["data"]["id"].as_str().unwrap().to_string();

    let (status, decided) = send(
        app(),
        "POST",
        &format!("/api/v1/leave/applications/{first_id}/decision"),
        &delegate,
        Some(json!({ "decision": "approve", "comment": "Covering for manager" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{decided}");
    assert_eq!(decided["data"]["status"], "approved");

    // Revoking the delegation removes the right again.
    let (status, second) = apply(app(), "2026-12-28", "2026-12-29").await;
    assert_eq!(status, StatusCode::CREATED, "{second}");
    let second_id = second["data"]["id"].as_str().unwrap().to_string();
    let (status, _) = send(
        app(),
        "DELETE",
        &format!("/api/v1/leave/delegations/{delegation_id}"),
        &manager,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = send(
        app(),
        "POST",
        &format!("/api/v1/leave/applications/{second_id}/decision"),
        &delegate,
        Some(json!({ "decision": "approve" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}
