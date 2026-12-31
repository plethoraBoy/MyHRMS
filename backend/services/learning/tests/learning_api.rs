//! Database-backed tests for the learning API against an employee-service stub.

use axum::body::{Body, to_bytes};
use axum::extract::{Path, State};
use axum::http::{Request, StatusCode};
use axum::routing::get;
use axum::{Json, Router};
use hrms_learning::api;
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
    async fn reports(Path(_id): Path<Uuid>) -> Json<Value> {
        Json(json!({ "data": [] }))
    }
    async fn employee(Path(_id): Path<Uuid>) -> Json<Value> {
        Json(json!({ "data": { "id": Uuid::nil() } }))
    }
    let app = Router::new()
        .route("/internal/employees/by-user/{user_id}", get(by_user))
        .route("/internal/employees/{id}/reports", get(reports))
        .route("/internal/employees/{id}", get(employee))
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
async fn capacity_is_enforced_and_status_needs_manage(db: PgPool) {
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant).await;
    let employee = Uuid::new_v4();
    let user = Uuid::new_v4();
    let outsider_user = Uuid::new_v4();
    let url = stub_employee_service(Stub {
        employee,
        outsider_employee: Uuid::new_v4(),
        outsider_user,
    })
    .await;
    let hr = token(
        tenant,
        Uuid::new_v4(),
        &["hr_manager"],
        &["learning.view", "learning.manage"],
    );
    let me = token(tenant, user, &["employee"], &["learning.view"]);
    let outsider = token(tenant, outsider_user, &["employee"], &["learning.view"]);

    let (status, course) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/learning/courses",
        &hr,
        Some(json!({ "title": "Security awareness", "is_mandatory": true })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{course}");
    let course_id = course["data"]["id"].as_str().unwrap().to_string();

    let (status, session) = send(
        app(db.clone(), url.clone()),
        "POST",
        &format!("/api/v1/learning/courses/{course_id}/sessions"),
        &hr,
        Some(json!({ "starts_at": "2027-01-10T09:00:00Z", "ends_at": "2027-01-10T11:00:00Z", "capacity": 1 })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    let session_id = session["data"]["id"].as_str().unwrap().to_string();

    let enroll = |token: String| {
        let app = app(db.clone(), url.clone());
        let uri = format!("/api/v1/learning/sessions/{session_id}/enroll");
        async move { send(app, "POST", &uri, &token, None).await }
    };
    let (status, enrollment) = enroll(me.clone()).await;
    assert_eq!(status, StatusCode::CREATED, "{enrollment}");
    let enrollment_id = enrollment["data"]["id"].as_str().unwrap().to_string();
    assert_eq!(
        enroll(outsider.clone()).await.0,
        StatusCode::CONFLICT,
        "session is full"
    );
    assert_eq!(
        enroll(me.clone()).await.0,
        StatusCode::CONFLICT,
        "already enrolled"
    );

    let set_status = |token: String, status: &'static str, score: Option<i32>| {
        let app = app(db.clone(), url.clone());
        let uri = format!("/api/v1/learning/enrollments/{enrollment_id}/status");
        async move {
            send(
                app,
                "POST",
                &uri,
                &token,
                Some(json!({ "status": status, "score": score })),
            )
            .await
        }
    };
    assert_eq!(
        set_status(me.clone(), "attended", None).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        set_status(hr.clone(), "completed", None).await.0,
        StatusCode::CONFLICT,
        "attendance must come first"
    );
    assert_eq!(
        set_status(hr.clone(), "attended", None).await.0,
        StatusCode::OK
    );
    assert_eq!(
        set_status(hr.clone(), "completed", Some(95)).await.0,
        StatusCode::OK
    );
    assert_eq!(
        set_status(hr.clone(), "attended", None).await.0,
        StatusCode::CONFLICT,
        "completed is final"
    );

    let score: Option<rust_decimal::Decimal> =
        sqlx::query_scalar("SELECT score FROM learn.enrollments WHERE id = $1")
            .bind(Uuid::parse_str(&enrollment_id).unwrap())
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(score, Some(rust_decimal::Decimal::from(95)));
}

#[sqlx::test(migrations = "../../migrations")]
async fn certifications_are_scoped_and_expiry_is_computed(db: PgPool) {
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant).await;
    let employee = Uuid::new_v4();
    let outsider_user = Uuid::new_v4();
    let url = stub_employee_service(Stub {
        employee,
        outsider_employee: Uuid::new_v4(),
        outsider_user,
    })
    .await;
    let hr = token(
        tenant,
        Uuid::new_v4(),
        &["hr_manager"],
        &["learning.view", "learning.manage"],
    );
    let me = token(tenant, Uuid::new_v4(), &["employee"], &["learning.view"]);
    let outsider = token(tenant, outsider_user, &["employee"], &["learning.view"]);

    let soon = chrono::Utc::now().date_naive() + chrono::Duration::days(10);
    let (status, _) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/learning/certifications",
        &hr,
        Some(json!({ "employee_id": employee, "name": "First aid", "issued_on": "2026-01-01", "expires_on": soon })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);

    let mine = (send(
        app(db.clone(), url.clone()),
        "GET",
        "/api/v1/learning/certifications?page=1&per_page=20",
        &me,
        None,
    )
    .await)
        .1;
    assert_eq!(mine["data"].as_array().unwrap().len(), 1);
    assert_eq!(mine["data"][0]["state"], "expiring_soon");

    let theirs = (send(
        app(db.clone(), url.clone()),
        "GET",
        "/api/v1/learning/certifications?page=1&per_page=20",
        &outsider,
        None,
    )
    .await)
        .1;
    assert_eq!(theirs["data"].as_array().unwrap().len(), 0);

    let (status, _) = send(
        app(db, url),
        "POST",
        "/api/v1/learning/certifications",
        &me,
        Some(json!({ "employee_id": employee, "name": "Self-issued", "issued_on": "2026-01-01" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}
