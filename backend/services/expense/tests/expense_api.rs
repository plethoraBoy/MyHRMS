//! Database-backed tests for the expense API against an employee-service stub.

use axum::body::{Body, to_bytes};
use axum::extract::{Path, State};
use axum::http::{Request, StatusCode};
use axum::routing::get;
use axum::{Json, Router};
use hrms_expense::api;
use hrms_security::{JwtConfig, issue};
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

const INTERNAL: &str = "integration-internal-token";

#[derive(Clone)]
struct Stub {
    employee: Uuid,
    outsider_employee: Uuid,
    outsider_user: Uuid,
    manager_employee: Uuid,
    manager_user: Uuid,
}

async fn stub_employee_service(stub: Stub) -> String {
    async fn by_user(Path(user_id): Path<Uuid>, State(state): State<Stub>) -> Json<Value> {
        let employee = if user_id == state.outsider_user {
            state.outsider_employee
        } else if user_id == state.manager_user {
            state.manager_employee
        } else {
            state.employee
        };
        Json(json!({ "data": { "id": employee, "status": "active" } }))
    }
    async fn reports(Path(_id): Path<Uuid>) -> Json<Value> {
        Json(json!({ "data": [] }))
    }
    async fn manager(Path(_id): Path<Uuid>, State(state): State<Stub>) -> Json<Value> {
        Json(
            json!({ "data": { "manager_id": Uuid::nil(), "manager_user_id": state.manager_user } }),
        )
    }
    let app = Router::new()
        .route("/internal/employees/by-user/{user_id}", get(by_user))
        .route("/internal/employees/{id}/reports", get(reports))
        .route("/internal/employees/{id}/manager", get(manager))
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

fn app(db: PgPool, employee_url: String) -> Router {
    api::router_with_employee_url(db, jwt_config(), INTERNAL.into(), employee_url)
}

#[sqlx::test(migrations = "../../migrations")]
async fn claim_totals_and_category_limits(db: PgPool) {
    let tenant = Uuid::new_v4();
    let user = Uuid::new_v4();
    let url = stub_employee_service(Stub {
        employee: Uuid::new_v4(),
        outsider_employee: Uuid::new_v4(),
        outsider_user: Uuid::new_v4(),
        manager_employee: Uuid::new_v4(),
        manager_user: Uuid::new_v4(),
    })
    .await;
    let hr = token(
        tenant,
        Uuid::new_v4(),
        &["hr_manager"],
        &["expense.view", "expense.manage", "expense.approve"],
    );
    let me = token(
        tenant,
        user,
        &["employee"],
        &["expense.view", "expense.submit"],
    );

    let (status, category) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/expenses/categories",
        &hr,
        Some(json!({ "name": "Travel", "max_amount_per_item": "5000.00" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{category}");
    let category_id = category["data"]["id"].as_str().unwrap().to_string();

    let create = |amount: &'static str| {
        let app = app(db.clone(), url.clone());
        let me = me.clone();
        let category_id = category_id.clone();
        async move {
            send(
                app,
                "POST",
                "/api/v1/expenses/claims",
                &me,
                Some(json!({
                    "title": "Client visit",
                    "items": [
                        { "category_id": category_id, "expense_date": "2026-12-01", "amount": amount, "description": "Taxi" }
                    ]
                })),
            )
            .await
        }
    };
    let (status, claim) = create("1200.50").await;
    assert_eq!(status, StatusCode::CREATED, "{claim}");
    assert_eq!(claim["data"]["total_amount"], "1200.50");
    assert_eq!(claim["data"]["status"], "draft");
    assert_eq!(
        create("6000.00").await.0,
        StatusCode::UNPROCESSABLE_ENTITY,
        "category cap"
    );

    let (status, _) = send(
        app(db, url),
        "POST",
        "/api/v1/expenses/claims",
        &me,
        Some(json!({ "title": "Bad", "items": [{ "category_id": Uuid::new_v4(), "expense_date": "2026-12-01", "amount": "10.00" }] })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "unknown category");
}

#[sqlx::test(migrations = "../../migrations")]
async fn approval_flow_permissions_and_scope(db: PgPool) {
    let tenant = Uuid::new_v4();
    let other_tenant = Uuid::new_v4();
    let employee = Uuid::new_v4();
    let user = Uuid::new_v4();
    let manager_user = Uuid::new_v4();
    let outsider_user = Uuid::new_v4();
    let url = stub_employee_service(Stub {
        employee,
        outsider_employee: Uuid::new_v4(),
        outsider_user,
        manager_employee: Uuid::new_v4(),
        manager_user,
    })
    .await;
    let hr = token(
        tenant,
        Uuid::new_v4(),
        &["hr_manager"],
        &["expense.view", "expense.manage", "expense.approve"],
    );
    let me = token(
        tenant,
        user,
        &["employee"],
        &["expense.view", "expense.submit"],
    );
    let manager = token(
        tenant,
        manager_user,
        &["manager"],
        &["expense.view", "expense.approve"],
    );
    let outsider = token(tenant, outsider_user, &["employee"], &["expense.view"]);
    let foreign_hr = token(
        other_tenant,
        Uuid::new_v4(),
        &["hr_manager"],
        &["expense.view", "expense.approve"],
    );

    let (_, category) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/expenses/categories",
        &hr,
        Some(json!({ "name": "Meals" })),
    )
    .await;
    let category_id = category["data"]["id"].as_str().unwrap().to_string();
    let (_, claim) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/expenses/claims",
        &me,
        Some(json!({ "title": "Team lunch", "items": [{ "category_id": category_id, "expense_date": "2026-12-02", "amount": "250.00" }] })),
    )
    .await;
    let claim_id = claim["data"]["id"].as_str().unwrap().to_string();

    let set_status = |token: String, status: &'static str| {
        let app = app(db.clone(), url.clone());
        let uri = format!("/api/v1/expenses/claims/{claim_id}/status");
        async move {
            send(
                app,
                "POST",
                &uri,
                &token,
                Some(json!({ "status": status, "note": "checked" })),
            )
            .await
        }
    };

    assert_eq!(
        set_status(me.clone(), "approved").await.0,
        StatusCode::FORBIDDEN,
        "no approve permission"
    );
    assert_eq!(set_status(me.clone(), "submitted").await.0, StatusCode::OK);
    assert_eq!(
        set_status(me.clone(), "approved").await.0,
        StatusCode::FORBIDDEN,
        "self-approval"
    );

    let get_claim = |token: String| {
        let app = app(db.clone(), url.clone());
        let uri = format!("/api/v1/expenses/claims/{claim_id}");
        async move { send(app, "GET", &uri, &token, None).await }
    };
    assert_eq!(get_claim(me.clone()).await.0, StatusCode::OK);
    assert_eq!(get_claim(outsider.clone()).await.0, StatusCode::FORBIDDEN);
    assert_eq!(
        get_claim(foreign_hr.clone()).await.0,
        StatusCode::NOT_FOUND,
        "tenant isolation"
    );

    // A manager who is not this employee's manager cannot approve.
    assert_eq!(
        set_status(outsider.clone(), "approved").await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        set_status(manager.clone(), "approved").await.0,
        StatusCode::OK
    );
    assert_eq!(
        set_status(manager.clone(), "reimbursed").await.0,
        StatusCode::OK
    );
    assert_eq!(
        set_status(me.clone(), "cancelled").await.0,
        StatusCode::CONFLICT,
        "reimbursed is final"
    );
}
