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
    async fn by_id(Path(id): Path<Uuid>) -> Result<Json<Value>, StatusCode> {
        // Only the "known" tenant employee (nil) resolves; anything else simulates
        // a missing/cross-tenant employee.
        if id == Uuid::nil() {
            Ok(Json(
                json!({ "data": { "id": Uuid::nil(), "status": "active" } }),
            ))
        } else {
            Err(StatusCode::NOT_FOUND)
        }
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
        .route("/internal/employees/{id}", get(by_id))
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
    seed_tenant_named(db, tenant, "att-co").await;
}

async fn seed_tenant_named(db: &PgPool, tenant: Uuid, slug: &str) {
    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, 'Att Co', $2)")
        .bind(tenant)
        .bind(slug)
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

const SHIFT_BODY: &str = r#"{
    "name": "Morning",
    "code": "MORN",
    "start_time": "09:00",
    "end_time": "18:00",
    "grace_minutes": 5,
    "half_day_minutes": 200
}"#;

async fn create_shift(app: Router, token: &str, body: Value) -> (StatusCode, Value) {
    send(app, "POST", "/api/v1/attendance/shifts", token, Some(body)).await
}

#[sqlx::test(migrations = "../../migrations")]
async fn shift_crud_requires_manage_and_soft_deletes(db: PgPool) {
    let url = stub_employee_service(MANAGER_USER).await;
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant).await;
    let viewer = token(tenant, USER, &["employee"], &["attendance.view"]);
    let manager = token(
        tenant,
        MANAGER_USER,
        &["hr_manager"],
        &["attendance.view", "attendance.manage"],
    );

    // Read access is not enough to change shift configuration.
    let (status, _) = create_shift(
        app(db.clone(), url.clone()),
        &viewer,
        serde_json::from_str(SHIFT_BODY).unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, created) = create_shift(
        app(db.clone(), url.clone()),
        &manager,
        serde_json::from_str(SHIFT_BODY).unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let id = created["data"]["id"].as_str().unwrap().to_string();
    assert_eq!(created["data"]["start_time"], "09:00");
    assert_eq!(created["data"]["is_active"], true);

    // Same code in the same tenant is a conflict.
    let (status, _) = create_shift(
        app(db.clone(), url.clone()),
        &manager,
        serde_json::from_str(SHIFT_BODY).unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);

    let (status, listed) = send(
        app(db.clone(), url.clone()),
        "GET",
        "/api/v1/attendance/shifts",
        &viewer,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(listed["data"].as_array().unwrap().len(), 1);

    let (status, patched) = send(
        app(db.clone(), url.clone()),
        "PATCH",
        &format!("/api/v1/attendance/shifts/{id}"),
        &manager,
        Some(json!({ "name": "Day", "grace_minutes": 15 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{patched}");
    assert_eq!(patched["data"]["name"], "Day");
    assert_eq!(patched["data"]["grace_minutes"], 15);
    assert_eq!(patched["data"]["start_time"], "09:00");

    let (status, _) = send(
        app(db.clone(), url.clone()),
        "PATCH",
        &format!("/api/v1/attendance/shifts/{id}"),
        &viewer,
        Some(json!({ "name": "Hijack" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Soft delete keeps the row but deactivates it.
    let (status, deleted) = send(
        app(db.clone(), url.clone()),
        "DELETE",
        &format!("/api/v1/attendance/shifts/{id}"),
        &manager,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{deleted}");
    assert_eq!(deleted["data"]["is_active"], false);

    let (status, _) = send(
        app(db, url),
        "PATCH",
        &format!("/api/v1/attendance/shifts/{}", Uuid::new_v4()),
        &manager,
        Some(json!({ "name": "Missing" })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[sqlx::test(migrations = "../../migrations")]
async fn assignment_closes_the_previous_open_assignment(db: PgPool) {
    let url = stub_employee_service(MANAGER_USER).await;
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant).await;
    let manager = token(
        tenant,
        MANAGER_USER,
        &["hr_manager"],
        &["attendance.view", "attendance.manage"],
    );
    let viewer = token(tenant, USER, &["employee"], &["attendance.view"]);
    let employee = Uuid::nil();

    let (_, shift_a) = create_shift(
        app(db.clone(), url.clone()),
        &manager,
        json!({ "name": "A", "code": "A", "start_time": "09:00", "end_time": "18:00" }),
    )
    .await;
    let shift_a = shift_a["data"]["id"].as_str().unwrap().to_string();
    let (_, shift_b) = create_shift(
        app(db.clone(), url.clone()),
        &manager,
        json!({ "name": "B", "code": "B", "start_time": "10:00", "end_time": "19:00" }),
    )
    .await;
    let shift_b = shift_b["data"]["id"].as_str().unwrap().to_string();

    let (status, _) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/attendance/shifts/assignments",
        &viewer,
        Some(
            json!({ "employee_id": employee, "shift_id": shift_a, "effective_from": "2026-01-01" }),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, first) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/attendance/shifts/assignments",
        &manager,
        Some(
            json!({ "employee_id": employee, "shift_id": shift_a, "effective_from": "2026-01-01" }),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{first}");

    let (status, second) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/attendance/shifts/assignments",
        &manager,
        Some(
            json!({ "employee_id": employee, "shift_id": shift_b, "effective_from": "2026-02-01" }),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{second}");

    let (status, listed) = send(
        app(db.clone(), url.clone()),
        "GET",
        &format!("/api/v1/attendance/shifts/assignments?employee_id={employee}"),
        &manager,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let rows = listed["data"].as_array().unwrap();
    assert_eq!(rows.len(), 2);
    let a = rows
        .iter()
        .find(|r| r["shift_id"] == shift_a.as_str())
        .unwrap();
    assert_eq!(a["effective_to"], "2026-01-31");
    let b = rows
        .iter()
        .find(|r| r["shift_id"] == shift_b.as_str())
        .unwrap();
    assert!(b["effective_to"].is_null());

    // While an open assignment exists, a new one must start after it.
    let (status, _) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/attendance/shifts/assignments",
        &manager,
        Some(
            json!({ "employee_id": employee, "shift_id": shift_a, "effective_from": "2026-02-01" }),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // The open-assignment guard is also enforced at the database level.
    let duplicate = sqlx::query(
        "INSERT INTO att.employee_shift_assignments (tenant_id, employee_id, shift_id, effective_from)
         VALUES ($1, $2, $3, '2026-03-01')",
    )
    .bind(tenant)
    .bind(employee)
    .bind(Uuid::parse_str(&shift_a).unwrap())
    .execute(&db)
    .await;
    assert!(
        duplicate.is_err(),
        "a second open assignment must be rejected"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn assign_shift_rejects_cross_tenant_or_missing_employee(db: PgPool) {
    let url = stub_employee_service(MANAGER_USER).await;
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant).await;
    let manager = token(
        tenant,
        MANAGER_USER,
        &["hr_manager"],
        &["attendance.view", "attendance.manage"],
    );

    let (_, shift) = create_shift(
        app(db.clone(), url.clone()),
        &manager,
        json!({ "name": "A", "code": "A", "start_time": "09:00", "end_time": "18:00" }),
    )
    .await;
    let shift_id = shift["data"]["id"].as_str().unwrap().to_string();

    let (status, body) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/attendance/shifts/assignments",
        &manager,
        Some(json!({
            "employee_id": Uuid::new_v4(),
            "shift_id": shift_id,
            "effective_from": "2026-01-01"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");

    let (status, body) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/attendance/shifts/assignments",
        &manager,
        Some(json!({
            "employee_id": Uuid::new_v4(),
            "shift_id": shift_id,
            "effective_from": "2026-01-01"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");

    let count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM att.employee_shift_assignments WHERE tenant_id = $1",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(count, 0);
}

#[sqlx::test(migrations = "../../migrations")]
async fn check_in_uses_the_assigned_shift(db: PgPool) {
    let url = stub_employee_service(MANAGER_USER).await;
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant).await;
    let manager = token(
        tenant,
        MANAGER_USER,
        &["hr_manager"],
        &["attendance.view", "attendance.manage"],
    );
    let employee = token(tenant, USER, &["employee"], &["attendance.view"]);

    // Starts at midnight with no grace and a zero half-day threshold, so both
    // the late minutes and the checkout status differ from the tenant policy
    // (09:30, 10 min grace, 240 min half day) at any time of day.
    let (status, shift) = create_shift(
        app(db.clone(), url.clone()),
        &manager,
        json!({
            "name": "Early", "code": "EARLY", "start_time": "00:00", "end_time": "18:30",
            "grace_minutes": 0, "half_day_minutes": 0
        }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{shift}");
    let shift_id = shift["data"]["id"].as_str().unwrap().to_string();

    let (status, assigned) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/attendance/shifts/assignments",
        &manager,
        Some(json!({ "employee_id": Uuid::nil(), "shift_id": shift_id, "effective_from": "2020-01-01" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{assigned}");

    let (status, record) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/attendance/check-in",
        &employee,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{record}");
    assert_eq!(record["data"]["shift_id"], shift_id.as_str());
    let check_in =
        chrono::DateTime::parse_from_rfc3339(record["data"]["check_in_at"].as_str().unwrap())
            .unwrap()
            .with_timezone(&chrono::Utc);
    let expected_late = check_in
        .time()
        .signed_duration_since(chrono::NaiveTime::MIN)
        .num_minutes()
        .max(0);
    assert_eq!(
        record["data"]["late_minutes"].as_i64().unwrap(),
        expected_late,
        "late minutes must be measured from the assigned shift, not the policy"
    );

    // Zero worked minutes is `present` only because the assigned shift's
    // half-day threshold is 0; the tenant policy would call it absent.
    let (status, out) = send(
        app(db, url),
        "POST",
        "/api/v1/attendance/check-out",
        &employee,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{out}");
    assert_eq!(out["data"]["status"], "present");
}

#[sqlx::test(migrations = "../../migrations")]
async fn check_in_falls_back_to_policy_without_a_covering_assignment(db: PgPool) {
    let url = stub_employee_service(MANAGER_USER).await;
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant).await;
    let manager = token(
        tenant,
        MANAGER_USER,
        &["hr_manager"],
        &["attendance.view", "attendance.manage"],
    );
    let employee = token(tenant, USER, &["employee"], &["attendance.view"]);

    let (_, shift) = create_shift(
        app(db.clone(), url.clone()),
        &manager,
        json!({
            "name": "Tomorrow", "code": "TMR", "start_time": "00:00", "end_time": "18:30",
            "grace_minutes": 0, "half_day_minutes": 0
        }),
    )
    .await;
    let shift_id = shift["data"]["id"].as_str().unwrap().to_string();
    let tomorrow = chrono::Utc::now().date_naive() + chrono::Duration::days(1);
    let (status, assigned) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/attendance/shifts/assignments",
        &manager,
        Some(
            json!({ "employee_id": Uuid::nil(), "shift_id": shift_id, "effective_from": tomorrow }),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{assigned}");

    let (status, record) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/attendance/check-in",
        &employee,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{record}");
    assert!(
        record["data"]["shift_id"].is_null(),
        "an assignment starting tomorrow must not apply today"
    );

    // Policy defaults (half day = 240) are back in charge.
    let (status, out) = send(
        app(db, url),
        "POST",
        "/api/v1/attendance/check-out",
        &employee,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{out}");
    assert_eq!(out["data"]["status"], "absent");
}

#[sqlx::test(migrations = "../../migrations")]
async fn shifts_and_assignments_are_tenant_isolated(db: PgPool) {
    let url = stub_employee_service(MANAGER_USER).await;
    let tenant_a = Uuid::new_v4();
    let tenant_b = Uuid::new_v4();
    seed_tenant_named(&db, tenant_a, "att-a").await;
    seed_tenant_named(&db, tenant_b, "att-b").await;
    let manager_a = token(
        tenant_a,
        MANAGER_USER,
        &["hr_manager"],
        &["attendance.view", "attendance.manage"],
    );
    let manager_b = token(
        tenant_b,
        MANAGER_USER,
        &["hr_manager"],
        &["attendance.view", "attendance.manage"],
    );

    let (_, shift) = create_shift(
        app(db.clone(), url.clone()),
        &manager_a,
        json!({ "name": "A", "code": "A", "start_time": "09:00", "end_time": "18:00" }),
    )
    .await;
    let shift_id = shift["data"]["id"].as_str().unwrap().to_string();

    let (status, listed) = send(
        app(db.clone(), url.clone()),
        "GET",
        "/api/v1/attendance/shifts",
        &manager_b,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(listed["data"].as_array().unwrap().is_empty());

    let (status, _) = send(
        app(db.clone(), url.clone()),
        "PATCH",
        &format!("/api/v1/attendance/shifts/{shift_id}"),
        &manager_b,
        Some(json!({ "name": "Hijacked" })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (status, _) = send(
        app(db.clone(), url.clone()),
        "DELETE",
        &format!("/api/v1/attendance/shifts/{shift_id}"),
        &manager_b,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Another tenant's shift cannot be assigned.
    let (status, _) = send(
        app(db.clone(), url.clone()),
        "POST",
        "/api/v1/attendance/shifts/assignments",
        &manager_b,
        Some(json!({ "employee_id": Uuid::nil(), "shift_id": shift_id, "effective_from": "2026-01-01" })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (status, assignments) = send(
        app(db, url),
        "GET",
        &format!(
            "/api/v1/attendance/shifts/assignments?employee_id={}",
            Uuid::nil()
        ),
        &manager_b,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(assignments["data"].as_array().unwrap().is_empty());
}
