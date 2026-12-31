//! Database-backed tests for the onboarding API against an employee-service stub.

use axum::body::{Body, to_bytes};
use axum::extract::{Path, State};
use axum::http::{Request, StatusCode};
use axum::routing::get;
use axum::{Json, Router};
use hrms_onboarding::api;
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
}

async fn stub_employee_service(stub: Stub) -> String {
    async fn by_user(Path(user_id): Path<Uuid>, State(state): State<Stub>) -> Json<Value> {
        let employee = if user_id == state.outsider_user {
            state.outsider_employee
        } else {
            state.employee
        };
        Json(json!({ "data": { "id": employee, "status": "active" } }))
    }
    async fn by_id(Path(id): Path<Uuid>, State(state): State<Stub>) -> (StatusCode, Json<Value>) {
        if id == state.employee || id == state.outsider_employee {
            (
                StatusCode::OK,
                Json(json!({ "data": { "id": id, "status": "active" } })),
            )
        } else {
            (
                StatusCode::NOT_FOUND,
                Json(json!({ "error": { "code": "NOT_FOUND", "message": "unknown" } })),
            )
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

async fn seed_tenant(db: &PgPool, tenant: Uuid) {
    let slug = format!("t-{}", &tenant.simple().to_string()[..12]);
    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, $2, $3)")
        .bind(tenant)
        .bind(&slug)
        .bind(&slug)
        .execute(db)
        .await
        .unwrap();
}

fn app(db: PgPool, employee_url: String) -> Router {
    api::router_with_employee_url(db, jwt_config(), INTERNAL.into(), employee_url)
}

#[sqlx::test(migrations = "../../migrations")]
async fn template_case_creation_and_scope(db: PgPool) {
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant).await;
    let user = Uuid::new_v4();
    let outsider_user = Uuid::new_v4();
    let me_employee = Uuid::new_v4();
    let outsider_employee = Uuid::new_v4();
    let url = stub_employee_service(Stub {
        employee: me_employee,
        outsider_employee,
        outsider_user,
    })
    .await;

    let hr = token(
        tenant,
        Uuid::new_v4(),
        &["hr_manager"],
        &["onboarding.view", "onboarding.manage"],
    );
    let me = token(tenant, user, &["employee"], &["onboarding.view"]);
    let outsider = token(tenant, outsider_user, &["employee"], &["onboarding.view"]);
    let foreign_tenant = Uuid::new_v4();
    seed_tenant(&db, foreign_tenant).await;
    let foreign_hr = token(
        foreign_tenant,
        Uuid::new_v4(),
        &["hr_manager"],
        &["onboarding.view", "onboarding.manage"],
    );

    let (status, template) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/onboarding/templates",
        &hr,
        Some(json!({
            "kind": "onboarding",
            "name": "Engineer start",
            "tasks": [
                { "title": "Sign contract", "offset_days": 0 },
                { "title": "Laptop handover", "offset_days": 7, "is_required": true },
                { "title": "Team lunch", "offset_days": 1, "is_required": false }
            ]
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{template}");
    assert_eq!(template["data"]["task_count"], 3);
    let template_id = template["data"]["id"].as_str().unwrap().to_string();

    let (status, case) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/onboarding/cases",
        &hr,
        Some(json!({
            "employee_id": me_employee,
            "template_id": template_id,
            "start_date": "2026-01-05"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{case}");
    assert_eq!(case["data"]["case"]["status"], "pending");
    assert_eq!(case["data"]["case"]["kind"], "onboarding");
    assert_eq!(case["data"]["case"]["total_tasks"], 3);
    let tasks = case["data"]["tasks"].as_array().unwrap();
    assert_eq!(tasks[0]["due_date"], "2026-01-05");
    assert_eq!(tasks[1]["due_date"], "2026-01-12", "offset applied");
    assert_eq!(tasks[2]["due_date"], "2026-01-06");
    let case_id = case["data"]["case"]["id"].as_str().unwrap().to_string();

    let list = |token: String| {
        let app = app(db.clone(), url.clone());
        async move { send(app, "GET", "/api/v1/onboarding/cases", &token, None).await }
    };
    assert_eq!(
        list(me.clone()).await.1["data"].as_array().unwrap().len(),
        1
    );
    assert_eq!(
        list(outsider.clone()).await.1["data"]
            .as_array()
            .unwrap()
            .len(),
        0
    );
    assert_eq!(
        list(hr.clone()).await.1["data"].as_array().unwrap().len(),
        1
    );
    assert_eq!(
        list(foreign_hr.clone()).await.1["data"]
            .as_array()
            .unwrap()
            .len(),
        0,
        "tenant isolation"
    );

    let detail = |token: String| {
        let app = app(db.clone(), url.clone());
        let uri = format!("/api/v1/onboarding/cases/{case_id}");
        async move { send(app, "GET", &uri, &token, None).await }
    };
    assert_eq!(detail(me.clone()).await.0, StatusCode::OK);
    assert_eq!(detail(outsider.clone()).await.0, StatusCode::FORBIDDEN);
    assert_eq!(detail(foreign_hr.clone()).await.0, StatusCode::NOT_FOUND);

    let (status, _) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/onboarding/cases",
        &hr,
        Some(json!({
            "employee_id": Uuid::new_v4(),
            "template_id": template_id,
            "start_date": "2026-01-05"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "unknown employee");

    let (status, _) = send(
        app(db, url),
        "POST",
        "/api/v1/onboarding/templates",
        &hr,
        Some(json!({ "kind": "promotion", "name": "Bad kind" })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

#[sqlx::test(migrations = "../../migrations")]
async fn task_permissions_auto_completion_and_guards(db: PgPool) {
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant).await;
    let user = Uuid::new_v4();
    let outsider_user = Uuid::new_v4();
    let me_employee = Uuid::new_v4();
    let outsider_employee = Uuid::new_v4();
    let url = stub_employee_service(Stub {
        employee: me_employee,
        outsider_employee,
        outsider_user,
    })
    .await;
    let hr = token(
        tenant,
        Uuid::new_v4(),
        &["hr_manager"],
        &["onboarding.view", "onboarding.manage"],
    );
    let me = token(tenant, user, &["employee"], &["onboarding.view"]);

    let (_, template) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/onboarding/templates",
        &hr,
        Some(json!({
            "kind": "onboarding",
            "name": "Day one",
            "tasks": [
                { "title": "Required step" },
                { "title": "Optional step", "is_required": false }
            ]
        })),
    )
    .await;
    let template_id = template["data"]["id"].as_str().unwrap().to_string();

    let create_case = |token: String, employee: Uuid| {
        let app = app(db.clone(), url.clone());
        let template_id = template_id.clone();
        async move {
            send(
                app,
                "POST",
                "/api/v1/onboarding/cases",
                &token,
                Some(json!({
                    "employee_id": employee,
                    "template_id": template_id,
                    "start_date": "2026-02-01"
                })),
            )
            .await
        }
    };

    let (status, mine) = create_case(hr.clone(), me_employee).await;
    assert_eq!(status, StatusCode::CREATED, "{mine}");
    let case_id = mine["data"]["case"]["id"].as_str().unwrap().to_string();
    let required_task = mine["data"]["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .find(|task| task["is_required"] == true)
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();

    let (_, other) = create_case(hr.clone(), outsider_employee).await;
    let other_task = other["data"]["tasks"][0]["id"]
        .as_str()
        .unwrap()
        .to_string();

    let set_task = |token: String, task_id: String, target: &'static str| {
        let app = app(db.clone(), url.clone());
        let uri = format!("/api/v1/onboarding/tasks/{task_id}/status");
        async move { send(app, "POST", &uri, &token, Some(json!({ "status": target }))).await }
    };

    assert_eq!(
        set_task(me.clone(), other_task.clone(), "done").await.0,
        StatusCode::FORBIDDEN,
        "cannot touch another employee's task"
    );

    let (status, task) = set_task(me.clone(), required_task.clone(), "done").await;
    assert_eq!(status, StatusCode::OK, "{task}");
    assert_eq!(task["data"]["status"], "done");

    let detail = |token: String, id: &str| {
        let app = app(db.clone(), url.clone());
        let uri = format!("/api/v1/onboarding/cases/{id}");
        async move { send(app, "GET", &uri, &token, None).await }
    };
    let (_, completed_detail) = detail(me.clone(), &case_id).await;
    assert_eq!(
        completed_detail["data"]["case"]["status"], "completed",
        "required tasks closed -> auto-complete"
    );
    assert!(completed_detail["data"]["case"]["completed_at"].is_string());

    assert_eq!(
        set_task(me.clone(), required_task, "skipped").await.0,
        StatusCode::CONFLICT,
        "done is final"
    );

    let set_case = |token: String, target: &'static str| {
        let app = app(db.clone(), url.clone());
        let uri = format!("/api/v1/onboarding/cases/{case_id}/status");
        async move { send(app, "POST", &uri, &token, Some(json!({ "status": target }))).await }
    };
    assert_eq!(
        set_case(me.clone(), "in_progress").await.0,
        StatusCode::FORBIDDEN,
        "only staff manage cases"
    );
    assert_eq!(
        set_case(hr.clone(), "in_progress").await.0,
        StatusCode::CONFLICT,
        "completed is final"
    );

    // A fresh case cannot skip the state machine even when tasks are open.
    let (_, fresh) = create_case(hr.clone(), me_employee).await;
    let fresh_id = fresh["data"]["case"]["id"].as_str().unwrap().to_string();
    let set_fresh = |token: String, target: &'static str| {
        let app = app(db.clone(), url.clone());
        let uri = format!("/api/v1/onboarding/cases/{fresh_id}/status");
        async move { send(app, "POST", &uri, &token, Some(json!({ "status": target }))).await }
    };
    assert_eq!(
        set_fresh(hr.clone(), "completed").await.0,
        StatusCode::CONFLICT
    );
    assert_eq!(set_fresh(hr.clone(), "in_progress").await.0, StatusCode::OK);
    assert_eq!(
        set_fresh(hr.clone(), "completed").await.0,
        StatusCode::CONFLICT,
        "required task still open"
    );

    // The employee can complete their own open task, which finishes the case.
    let (_, fresh_detail) = detail(me.clone(), &fresh_id).await;
    let open_required = fresh_detail["data"]["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .find(|task| task["is_required"] == true)
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    assert_eq!(
        set_task(me.clone(), open_required, "done").await.0,
        StatusCode::OK
    );
    let (_, finished) = detail(me.clone(), &fresh_id).await;
    assert_eq!(finished["data"]["case"]["status"], "completed");
}
