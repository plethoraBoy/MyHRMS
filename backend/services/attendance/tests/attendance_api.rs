//! Attendance service tests against PostgreSQL and a contract stub of the
//! employee service (the only upstream it calls).

use axum::body::{Body, to_bytes};
use axum::extract::Path;
use axum::http::{Request, StatusCode};
use axum::routing::get;
use axum::{Json, Router};
use hrms_attendance::api;
use hrms_security::{JwtConfig, issue};
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

const INTERNAL: &str = "integration-internal-token";

async fn stub_employee_service(manager_user: Uuid) -> String {
    async fn by_user(Path(_user_id): Path<Uuid>) -> Json<Value> {
        Json(json!({ "data": { "id": Uuid::nil(), "status": "active" } }))
    }
    async fn reports(Path(_id): Path<Uuid>) -> Json<Value> {
        Json(json!({ "data": [Uuid::max()] }))
    }
    async fn manager(
        Path(_id): Path<Uuid>,
        manager_user: axum::extract::State<Uuid>,
    ) -> Json<Value> {
        Json(json!({ "data": { "manager_id": Uuid::nil(), "manager_user_id": *manager_user } }))
    }
    let app = Router::new()
        .route("/internal/employees/by-user/{user_id}", get(by_user))
        .route("/internal/employees/{id}/reports", get(reports))
        .route("/internal/employees/{id}/manager", get(manager))
        .with_state(manager_user);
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

async fn seed_tenant(db: &PgPool, tenant: Uuid) {
    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, 'Att Co', 'att-co')")
        .bind(tenant)
        .execute(db)
        .await
        .unwrap();
}

fn app(db: PgPool, employee_url: String) -> Router {
    api::router_with_employee_url(db, jwt_config(), INTERNAL.into(), employee_url)
}

const USER: Uuid = Uuid::from_u128(1);
const MANAGER_USER: Uuid = Uuid::from_u128(2);

#[sqlx::test(migrations = "../../migrations")]
async fn check_in_is_unique_per_day_and_check_out_computes_totals(db: PgPool) {
    let url = stub_employee_service(MANAGER_USER).await;
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant).await;
    let token = token(tenant, USER, &["employee"], &["attendance.view"]);

    let (status, first) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/attendance/check-in",
        &token,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{first}");
    assert!(!first["data"]["check_in_at"].is_null());

    let (status, _) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/attendance/check-in",
        &token,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);

    let (status, out) = send(
        app(db, url),
        "POST",
        "/api/v1/attendance/check-out",
        &token,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{out}");
    assert!(!out["data"]["check_out_at"].is_null());
    assert!(out["data"]["worked_minutes"].as_i64().is_some());
}

#[sqlx::test(migrations = "../../migrations")]
async fn reads_are_scoped_to_self_and_reports(db: PgPool) {
    let url = stub_employee_service(MANAGER_USER).await;
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant).await;
    let token = token(tenant, USER, &["employee"], &["attendance.view"]);

    let (status, _) = send(
        app(db.clone(), url.clone()),
        "GET",
        &format!("/api/v1/attendance?employee_id={}", Uuid::new_v4()),
        &token,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // The stub reports Uuid::max() as a direct report, which is in scope.
    let (status, _) = send(
        app(db.clone(), url),
        "GET",
        &format!("/api/v1/attendance?employee_id={}", Uuid::max()),
        &token,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
}

#[sqlx::test(migrations = "../../migrations")]
async fn correction_is_approved_by_the_manager_and_updates_the_record(db: PgPool) {
    let url = stub_employee_service(MANAGER_USER).await;
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant).await;
    let employee = token(
        tenant,
        USER,
        &["employee"],
        &["attendance.view", "attendance.correct"],
    );
    let manager = token(
        tenant,
        MANAGER_USER,
        &["manager"],
        &["attendance.view", "attendance.approve"],
    );

    let (status, record) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/attendance/check-in",
        &employee,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let record_id = record["data"]["id"].as_str().unwrap().to_string();

    let (status, correction) = send(
        app(db.clone(), url.clone()),
        "POST",
        &format!("/api/v1/attendance/{record_id}/corrections"),
        &employee,
        Some(json!({ "requested_out": "2099-01-01T18:00:00Z", "reason": "Forgot to check out" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{correction}");
    let correction_id = correction["data"]["id"].as_str().unwrap().to_string();

    // The requester cannot approve their own correction.
    let self_token = token(tenant, USER, &["manager"], &["attendance.approve"]);
    let (status, _) = send(
        app(db.clone(), url.clone()),
        "POST",
        &format!("/api/v1/attendance/corrections/{correction_id}/decision"),
        &self_token,
        Some(json!({ "decision": "approve" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, decided) = send(
        app(db.clone(), url.clone()),
        "POST",
        &format!("/api/v1/attendance/corrections/{correction_id}/decision"),
        &manager,
        Some(json!({ "decision": "approve", "note": "ok" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{decided}");
    assert_eq!(decided["data"]["status"], "approved");

    let check_out: Option<chrono::DateTime<chrono::Utc>> =
        sqlx::query_scalar("SELECT check_out_at FROM att.attendance_records WHERE id = $1")
            .bind(Uuid::parse_str(&record_id).unwrap())
            .fetch_one(&db)
            .await
            .unwrap();
    assert!(check_out.is_some(), "approved correction must set checkout");
}
