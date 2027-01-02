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

async fn seed_tenant(db: &PgPool, tenant: Uuid, slug: &str) {
    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, $2, $3)")
        .bind(tenant)
        .bind(slug)
        .bind(slug)
        .execute(db)
        .await
        .unwrap();
}

fn app(db: PgPool, employee_url: String) -> Router {
    api::router_with_employee_url(db, jwt_config(), INTERNAL.into(), employee_url)
}

#[sqlx::test(migrations = "../../migrations")]
async fn claim_totals_and_category_limits(db: PgPool) {
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant, "expense-co").await;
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
    seed_tenant(&db, tenant, "expense-co").await;
    let other_tenant = Uuid::new_v4();
    seed_tenant(&db, other_tenant, "expense-other").await;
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

#[sqlx::test(migrations = "../../migrations")]
async fn travel_request_lifecycle_and_approval(db: PgPool) {
    let tenant = Uuid::new_v4();
    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, 'Travel Co', 'travel-co')")
        .bind(tenant)
        .execute(&db)
        .await
        .unwrap();
    let company_id: Uuid = sqlx::query_scalar(
        "INSERT INTO org.companies (tenant_id, name, country_code) VALUES ($1, 'Travel Co', 'IN') RETURNING id",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .unwrap();

    let employee = Uuid::new_v4();
    let me_user = Uuid::new_v4();
    let manager_user = Uuid::new_v4();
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
        outsider_employee: Uuid::new_v4(),
        outsider_user: Uuid::new_v4(),
        manager_employee: Uuid::new_v4(),
        manager_user,
    })
    .await;
    let me = token(
        tenant,
        me_user,
        &["employee"],
        &["expense.view", "expense.submit"],
    );
    let manager = token(
        tenant,
        manager_user,
        &["manager"],
        &["expense.view", "expense.approve"],
    );

    let (status, _travel) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/expenses/travel",
        &me,
        Some(json!({
            "purpose": "Client workshop",
            "destination": "Bengaluru",
            "travel_start": "2026-12-20",
            "travel_end": "2026-12-19",
            "estimated_cost": "20000.00"
        })),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "end before start refused"
    );

    let (status, travel) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/expenses/travel",
        &me,
        Some(json!({
            "purpose": "Client workshop",
            "destination": "Bengaluru",
            "travel_start": "2026-12-20",
            "travel_end": "2026-12-22",
            "estimated_cost": "20000.00"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{travel}");
    let travel_id = travel["data"]["id"].as_str().unwrap().to_string();

    let set_status = |token: String, status: &'static str, extra: Value| {
        let app = app(db.clone(), url.clone());
        let travel_id = travel_id.clone();
        async move {
            let mut body = json!({ "status": status });
            body.as_object_mut()
                .unwrap()
                .extend(extra.as_object().cloned().unwrap_or_default());
            send(
                app,
                "POST",
                &format!("/api/v1/expenses/travel/{travel_id}/status"),
                &token,
                Some(body),
            )
            .await
        }
    };

    assert_eq!(
        set_status(me.clone(), "approved", json!({})).await.0,
        StatusCode::CONFLICT,
        "draft cannot be approved directly"
    );
    assert_eq!(
        set_status(me.clone(), "submitted", json!({})).await.0,
        StatusCode::OK
    );
    assert_eq!(
        set_status(me.clone(), "approved", json!({})).await.0,
        StatusCode::FORBIDDEN,
        "owner cannot approve own trip"
    );
    assert_eq!(
        set_status(
            manager.clone(),
            "approved",
            json!({ "decision_note": "Safe travels" })
        )
        .await
        .0,
        StatusCode::OK
    );
    assert_eq!(
        set_status(me.clone(), "completed", json!({})).await.0,
        StatusCode::UNPROCESSABLE_ENTITY,
        "actual cost required"
    );
    let (status, done) = set_status(
        me.clone(),
        "completed",
        json!({ "actual_cost": "18500.00" }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{done}");
    assert_eq!(done["data"]["status"], "completed");
    assert_eq!(done["data"]["decision_note"], "Safe travels");
}

// --- P5 expense SoD regression tests ---

#[sqlx::test(migrations = "../../migrations")]
async fn reimbursement_blocks_self_and_requires_manager(db: PgPool) {
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant, "expense-sod").await;
    let employee = Uuid::new_v4();
    let owner_user = Uuid::new_v4();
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
    // Owner has approve permission too (to prove self-check is the blocker, not missing perm).
    let owner_approver = token(
        tenant,
        owner_user,
        &["manager"],
        &["expense.view", "expense.submit", "expense.approve"],
    );
    let manager = token(
        tenant,
        manager_user,
        &["manager"],
        &["expense.view", "expense.approve"],
    );
    let outsider_approver = token(
        tenant,
        outsider_user,
        &["manager"],
        &["expense.view", "expense.approve"],
    );

    let (_, category) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/expenses/categories",
        &hr,
        Some(json!({ "name": "Lodging" })),
    )
    .await;
    let category_id = category["data"]["id"].as_str().unwrap().to_string();
    let (_, claim) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/expenses/claims",
        &owner_approver,
        Some(json!({ "title": "Hotel", "items": [{ "category_id": category_id, "expense_date": "2026-12-03", "amount": "900.00" }] })),
    )
    .await;
    let claim_id = claim["data"]["id"].as_str().unwrap().to_string();

    let set_status = |tok: String, status: &'static str| {
        let app = app(db.clone(), url.clone());
        let uri = format!("/api/v1/expenses/claims/{claim_id}/status");
        async move { send(app, "POST", &uri, &tok, Some(json!({ "status": status }))).await }
    };

    assert_eq!(
        set_status(owner_approver.clone(), "submitted").await.0,
        StatusCode::OK
    );
    assert_eq!(
        set_status(manager.clone(), "approved").await.0,
        StatusCode::OK
    );

    // Non-manager approver cannot reimburse.
    assert_eq!(
        set_status(outsider_approver.clone(), "reimbursed").await.0,
        StatusCode::FORBIDDEN,
        "non-manager approver must not reimburse"
    );
    // Owner (who is also an approver) cannot reimburse their own claim.
    assert_eq!(
        set_status(owner_approver.clone(), "reimbursed").await.0,
        StatusCode::FORBIDDEN,
        "self-reimbursement must be blocked"
    );
    // The claimant's manager can reimburse.
    let (status, body) = set_status(manager.clone(), "reimbursed").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["status"], "reimbursed");
}

#[sqlx::test(migrations = "../../migrations")]
async fn reimbursement_fails_closed_when_actor_identity_unresolved(db: PgPool) {
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant, "expense-sod-unknown").await;
    let employee = Uuid::new_v4();
    let owner_user = Uuid::new_v4();
    let manager_user = Uuid::new_v4();
    let ghost_user = Uuid::new_v4(); // cannot be resolved by employee service

    // Stub: resolves owner/manager; returns 404 for ghost_user (unresolved identity).
    #[derive(Clone)]
    struct S2 {
        employee: Uuid,
        owner_user: Uuid,
        manager_employee: Uuid,
        manager_user: Uuid,
    }
    async fn by_user2(
        Path(user_id): Path<Uuid>,
        State(state): State<S2>,
    ) -> (StatusCode, Json<Value>) {
        if user_id == state.owner_user {
            return (
                StatusCode::OK,
                Json(json!({ "data": { "id": state.employee, "status": "active" } })),
            );
        }
        if user_id == state.manager_user {
            return (
                StatusCode::OK,
                Json(json!({ "data": { "id": state.manager_employee, "status": "active" } })),
            );
        }
        (
            StatusCode::NOT_FOUND,
            Json(json!({ "message": "not found" })),
        )
    }
    async fn reports2(Path(_id): Path<Uuid>) -> Json<Value> {
        Json(json!({ "data": [] }))
    }
    async fn manager2(Path(_id): Path<Uuid>, State(state): State<S2>) -> Json<Value> {
        Json(
            json!({ "data": { "manager_id": Uuid::nil(), "manager_user_id": state.manager_user } }),
        )
    }
    let stub = S2 {
        employee,
        owner_user,
        manager_employee: Uuid::new_v4(),
        manager_user,
    };
    let app_stub = Router::new()
        .route("/internal/employees/by-user/{user_id}", get(by_user2))
        .route("/internal/employees/{id}/reports", get(reports2))
        .route("/internal/employees/{id}/manager", get(manager2))
        .with_state(stub);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app_stub).await.unwrap();
    });
    let url = format!("http://{addr}");

    let hr = token(
        tenant,
        Uuid::new_v4(),
        &["hr_manager"],
        &["expense.view", "expense.manage", "expense.approve"],
    );
    let owner = token(
        tenant,
        owner_user,
        &["employee"],
        &["expense.view", "expense.submit"],
    );
    let manager = token(
        tenant,
        manager_user,
        &["manager"],
        &["expense.view", "expense.approve"],
    );
    // Elevated approver whose employee identity cannot be resolved by the employee service.
    let ghost_approver = token(
        tenant,
        ghost_user,
        &["hr_manager"],
        &["expense.view", "expense.approve"],
    );

    let (_, category) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/expenses/categories",
        &hr,
        Some(json!({ "name": "Taxi" })),
    )
    .await;
    let category_id = category["data"]["id"].as_str().unwrap().to_string();
    let (_, claim) = send(app(db.clone(), url.clone()), "POST", "/api/v1/expenses/claims", &owner,
        Some(json!({ "title": "Ride", "items": [{ "category_id": category_id, "expense_date": "2026-12-04", "amount": "100.00" }] }))).await;
    let claim_id = claim["data"]["id"].as_str().unwrap().to_string();

    let set_status = |tok: String, status: &'static str| {
        let app = app(db.clone(), url.clone());
        let uri = format!("/api/v1/expenses/claims/{claim_id}/status");
        async move { send(app, "POST", &uri, &tok, Some(json!({ "status": status }))).await }
    };

    assert_eq!(
        set_status(owner.clone(), "submitted").await.0,
        StatusCode::OK
    );
    assert_eq!(
        set_status(manager.clone(), "approved").await.0,
        StatusCode::OK
    );

    // Actor identity cannot be resolved => fail closed (even though elevated).
    assert_eq!(
        set_status(ghost_approver.clone(), "reimbursed").await.0,
        StatusCode::FORBIDDEN,
        "unresolved actor identity must fail closed for reimbursement"
    );

    // A resolved manager can still reimburse.
    let (status, body) = set_status(manager.clone(), "reimbursed").await;
    assert_eq!(status, StatusCode::OK, "{body}");
}

#[sqlx::test(migrations = "../../migrations")]
async fn travel_self_approval_blocked_even_with_approver_permission(db: PgPool) {
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant, "travel-sod").await;
    let employee = Uuid::new_v4();
    let owner_user = Uuid::new_v4();
    let manager_user = Uuid::new_v4();
    let url = stub_employee_service(Stub {
        employee,
        outsider_employee: Uuid::new_v4(),
        outsider_user: Uuid::new_v4(),
        manager_employee: Uuid::new_v4(),
        manager_user,
    })
    .await;

    // Owner is also an approver (e.g. manager role) - must still not self-approve.
    let owner_approver = token(
        tenant,
        owner_user,
        &["manager"],
        &["expense.view", "expense.submit", "expense.approve"],
    );
    let real_manager = token(
        tenant,
        manager_user,
        &["manager"],
        &["expense.view", "expense.approve"],
    );

    let (status, travel) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/expenses/travel",
        &owner_approver,
        Some(json!({
            "purpose": "Conference",
            "destination": "Pune",
            "travel_start": "2026-12-10",
            "travel_end": "2026-12-11",
            "estimated_cost": "5000.00"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{travel}");
    let travel_id = travel["data"]["id"].as_str().unwrap().to_string();

    let set_status = |tok: String, status: &'static str| {
        let app = app(db.clone(), url.clone());
        let travel_id = travel_id.clone();
        async move {
            send(
                app,
                "POST",
                &format!("/api/v1/expenses/travel/{travel_id}/status"),
                &tok,
                Some(json!({ "status": status })),
            )
            .await
        }
    };

    assert_eq!(
        set_status(owner_approver.clone(), "submitted").await.0,
        StatusCode::OK
    );
    // Owner has expense.approve but is the traveller => must be blocked (no break-glass).
    assert_eq!(
        set_status(owner_approver.clone(), "approved").await.0,
        StatusCode::FORBIDDEN,
        "self-approval must be blocked even with approver permission"
    );
    assert_eq!(
        set_status(owner_approver.clone(), "rejected").await.0,
        StatusCode::FORBIDDEN,
        "self-rejection must be blocked even with approver permission"
    );
    // Independent manager can approve.
    let (status, body) = set_status(real_manager.clone(), "approved").await;
    assert_eq!(status, StatusCode::OK, "{body}");
}
