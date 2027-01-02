use axum::Router;
use axum::Json;
use axum::body::{Body, to_bytes};
use axum::extract::{Extension, Path, Query};
use axum::http::{Request, StatusCode};
use axum::routing::get;
use tokio::net::TcpListener;
use hrms_security::{JwtConfig, issue};
use serde::Deserialize;
use sqlx::PgPool;
use std::collections::HashMap;
use std::sync::Arc;
use tower::ServiceExt;
use uuid::Uuid;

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

fn app(db: PgPool) -> Router {
    hrms_payroll::api::router(db, jwt_config(), "integration-internal-token".into())
}

fn app_with_employee_url(db: PgPool, employee_url: String) -> Router {
    hrms_payroll::api::router_with_employee_url(
        db,
        jwt_config(),
        "integration-internal-token".into(),
        employee_url,
    )
}

async fn get_req(app: Router, uri: &str, token: &str) -> (StatusCode, String) {
    let response = app
        .oneshot(
            Request::builder()
                .uri(uri)
                .header("authorization", format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (status, String::from_utf8_lossy(&bytes).to_string())
}

async fn post_req(app: Router, uri: &str, token: &str) -> (StatusCode, String) {
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(uri)
                .header("authorization", format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (status, String::from_utf8_lossy(&bytes).to_string())
}

async fn seed_tenant(db: &PgPool, id: Uuid, slug: &str) {
    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, $2, $2)")
        .bind(id)
        .bind(slug)
        .execute(db)
        .await
        .unwrap();
}

async fn seed_user(db: &PgPool, tenant: Uuid, user: Uuid, email: &str) {
    sqlx::query(
        "INSERT INTO auth.users (id, tenant_id, email, full_name, password_hash) VALUES ($1,$2,$3,'User','hash')",
    )
    .bind(user)
    .bind(tenant)
    .bind(email)
    .execute(db)
    .await
    .unwrap();
}

async fn seed_run_with_two_payslips(db: &PgPool, tenant: Uuid) -> (Uuid, Uuid, Uuid) {
    let period: Uuid = sqlx::query_scalar(
        "INSERT INTO payroll.periods (tenant_id, year, month) VALUES ($1, 2026, 10) RETURNING id",
    )
    .bind(tenant)
    .fetch_one(db)
    .await
    .unwrap();
    let run: Uuid = sqlx::query_scalar(
        "INSERT INTO payroll.runs (tenant_id, period_id, status) VALUES ($1,$2,'processed') RETURNING id",
    )
    .bind(tenant)
    .bind(period)
    .fetch_one(db)
    .await
    .unwrap();
    let emp_a = Uuid::new_v4();
    let emp_b = Uuid::new_v4();
    for (emp, gross, ded, net) in [
        (emp_a, "1000.00", "100.00", "900.00"),
        (emp_b, "2000.00", "200.00", "1800.00"),
    ] {
        sqlx::query(
            r#"INSERT INTO payroll.payslips
               (tenant_id, run_id, employee_id, period_year, period_month, gross, deductions, net, currency)
               VALUES ($1,$2,$3,2026,10,$4,$5,$6,'INR')"#,
        )
        .bind(tenant)
        .bind(run)
        .bind(emp)
        .bind({ use std::str::FromStr; rust_decimal::Decimal::from_str(gross).unwrap() })
        .bind({ use std::str::FromStr; rust_decimal::Decimal::from_str(ded).unwrap() })
        .bind({ use std::str::FromStr; rust_decimal::Decimal::from_str(net).unwrap() })
        .execute(db)
        .await
        .unwrap();
    }
    sqlx::query("UPDATE payroll.runs SET totals_earnings=3000, totals_deductions=300, totals_net=2700 WHERE id=$1")
        .bind(run).execute(db).await.unwrap();
    (run, emp_a, emp_b)
}

#[derive(Clone)]
struct StubState {
    map: Arc<HashMap<(Uuid, Uuid), Uuid>>,
}

#[derive(Deserialize)]
struct ByUserQuery {
    tenant_id: Uuid,
}

async fn by_user(
    Extension(state): Extension<StubState>,
    Path(user_id): Path<Uuid>,
    Query(q): Query<ByUserQuery>,
) -> Result<Json<serde_json::Value>, StatusCode> {
    if let Some(emp_id) = state.map.get(&(q.tenant_id, user_id)) {
        return Ok(Json(serde_json::json!({"data": {"id": emp_id}})));
    }
    Err(StatusCode::NOT_FOUND)
}

async fn start_employee_stub(map: HashMap<(Uuid, Uuid), Uuid>) -> String {
    let router = Router::new()
        .route("/internal/employees/by-user/{user_id}", get(by_user))
        .layer(Extension(StubState { map: Arc::new(map) }));
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, router).await.unwrap();
    });
    format!("http://{addr}")
}

#[sqlx::test(migrations = "../../migrations")]
async fn non_elevated_run_detail_and_exports_are_scoped_to_self(db: PgPool) {
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant, "p4-a").await;
    let (run, emp_a, _emp_b) = seed_run_with_two_payslips(&db, tenant).await;

    let user = Uuid::new_v4();
    seed_user(&db, tenant, user, "emp@p4-a.local").await;
    // map this user to emp_a only
    let mut map = HashMap::new();
    map.insert((tenant, user), emp_a);
    let employee_url = start_employee_stub(map).await;

    let t = token(tenant, user, &["employee"], &["payroll.view"]);
    let (status, body) = get_req(
        app_with_employee_url(db.clone(), employee_url.clone()),
        &format!("/api/v1/payroll/runs/{run}"),
        &t,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let v: serde_json::Value = serde_json::from_str(&body).unwrap();
    let slips = v["data"]["payslips"].as_array().unwrap();
    assert_eq!(slips.len(), 1, "non-elevated must only see own payslip");
    assert_eq!(slips[0]["employee_id"].as_str().unwrap(), emp_a.to_string());

    let (status, body) = get_req(
        app_with_employee_url(db.clone(), employee_url.clone()),
        &format!("/api/v1/payroll/runs/{run}/payslips.csv"),
        &t,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let v: serde_json::Value = serde_json::from_str(&body).unwrap();
    let csv = v["data"].as_str().unwrap();
    assert!(csv.contains(&emp_a.to_string()), "own row present");
    assert!(
        !csv.contains(&_emp_b.to_string()),
        "other employee must not leak"
    );
    // totals should reflect only scoped rows
    assert!(csv.contains("TOTAL,,,1000.00,100.00,900.00,"));

    let (status, body) = get_req(
        app_with_employee_url(db.clone(), employee_url.clone()),
        &format!("/api/v1/payroll/runs/{run}/journal.csv"),
        &t,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(body.contains("900.00"), "own net present");
    assert!(
        !body.contains("1800.00"),
        "other employee net must not leak"
    );

    // elevated HR still sees all
    let hr_user = Uuid::new_v4();
    seed_user(&db, tenant, hr_user, "hr@p4-a.local").await;
    let hr = token(tenant, hr_user, &["hr_manager"], &["payroll.view"]);
    let (status, body) =
        get_req(app(db.clone()), &format!("/api/v1/payroll/runs/{run}"), &hr).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let v: serde_json::Value = serde_json::from_str(&body).unwrap();
    let slips = v["data"]["payslips"].as_array().unwrap();
    assert_eq!(slips.len(), 2, "HR must see all payslips");
}

#[sqlx::test(migrations = "../../migrations")]
async fn reset_and_delete_blocked_on_approved_run(db: PgPool) {
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant, "p4-b").await;
    let (run, _emp_a, _emp_b) = seed_run_with_two_payslips(&db, tenant).await;
    // move run to approved
    sqlx::query("UPDATE payroll.runs SET status='approved' WHERE id=$1")
        .bind(run)
        .execute(&db)
        .await
        .unwrap();
    let slip_id: Uuid =
        sqlx::query_scalar("SELECT id FROM payroll.payslips WHERE run_id=$1 LIMIT 1")
            .bind(run)
            .fetch_one(&db)
            .await
            .unwrap();

    let admin = Uuid::new_v4();
    seed_user(&db, tenant, admin, "admin@p4-b.local").await;
    let t = token(
        tenant,
        admin,
        &["tenant_admin"],
        &["payroll.approve", "payroll.view"],
    );

    let (status, body) = post_req(
        app(db.clone()),
        &format!("/api/v1/payroll/runs/{run}/reset"),
        &t,
    )
    .await;
    assert_eq!(
        status,
        StatusCode::CONFLICT,
        "reset must be blocked on approved: {body}"
    );

    let (status, body) = {
        let response = app(db.clone())
            .oneshot(
                Request::builder()
                    .method("DELETE")
                    .uri(format!("/api/v1/payroll/payslips/{slip_id}"))
                    .header("authorization", format!("Bearer {t}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (status, String::from_utf8_lossy(&bytes).to_string())
    };
    assert_eq!(
        status,
        StatusCode::CONFLICT,
        "delete must be blocked on approved: {body}"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn reset_and_delete_require_permission_not_role_name(db: PgPool) {
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant, "p4-c").await;
    let (run, _emp_a, _emp_b) = seed_run_with_two_payslips(&db, tenant).await; // processed
    let slip_id: Uuid =
        sqlx::query_scalar("SELECT id FROM payroll.payslips WHERE run_id=$1 LIMIT 1")
            .bind(run)
            .fetch_one(&db)
            .await
            .unwrap();

    let user = Uuid::new_v4();
    seed_user(&db, tenant, user, "nope@p4-c.local").await;
    // has tenant_admin role name but no payroll.approve permission (tests permission, not role)
    let t = token(tenant, user, &["tenant_admin"], &["payroll.view"]);

    let (status, _body) = post_req(
        app(db.clone()),
        &format!("/api/v1/payroll/runs/{run}/reset"),
        &t,
    )
    .await;
    assert_eq!(
        status,
        StatusCode::FORBIDDEN,
        "reset must require permission"
    );

    let response = app(db.clone())
        .oneshot(
            Request::builder()
                .method("DELETE")
                .uri(format!("/api/v1/payroll/payslips/{slip_id}"))
                .header("authorization", format!("Bearer {t}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(
        response.status(),
        StatusCode::FORBIDDEN,
        "delete must require permission"
    );
}
#[sqlx::test(migrations = "../../migrations")]
async fn tenant_mismatch_cannot_access_run_detail_or_export(db: PgPool) {
    let tenant = Uuid::new_v4();
    let other = Uuid::new_v4();
    seed_tenant(&db, tenant, "p4-d1").await;
    seed_tenant(&db, other, "p4-d2").await;
    let (run, _emp_a, _emp_b) = seed_run_with_two_payslips(&db, tenant).await;

    let outsider = Uuid::new_v4();
    seed_user(&db, other, outsider, "out@p4-d2.local").await;
    let t = token(other, outsider, &["hr_manager"], &["payroll.view"]);

    let (status, _body) =
        get_req(app(db.clone()), &format!("/api/v1/payroll/runs/{run}"), &t).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (status, _body) = get_req(
        app(db.clone()),
        &format!("/api/v1/payroll/runs/{run}/payslips.csv"),
        &t,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (status, _body) = get_req(
        app(db.clone()),
        &format!("/api/v1/payroll/runs/{run}/journal.csv"),
        &t,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}
