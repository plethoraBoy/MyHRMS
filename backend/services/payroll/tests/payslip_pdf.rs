//! Database-backed tests for the payslip PDF download: authorization,
//! employee self-scoping and tenant isolation. The employee directory (the
//! only upstream the payroll service calls) is stubbed locally.

use axum::body::{Body, to_bytes};
use axum::extract::{Path, State};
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

/// Stub of `GET /internal/employees/by-user/{user_id}`: every login maps to the
/// same employee, which is enough to exercise self-scoping.
async fn stub_employee_service(employee: Uuid) -> String {
    async fn by_user(Path(_user_id): Path<Uuid>, State(employee): State<Uuid>) -> Json<Value> {
        Json(json!({ "data": { "id": employee } }))
    }
    let app = Router::new()
        .route("/internal/employees/by-user/{user_id}", get(by_user))
        .with_state(employee);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    format!("http://{addr}")
}

struct Download {
    status: StatusCode,
    content_type: String,
    disposition: String,
    bytes: Vec<u8>,
}

async fn download(app: Router, uri: &str, token: &str) -> Download {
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
    let header = |name: &str| {
        response
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default()
            .to_string()
    };
    let content_type = header("content-type");
    let disposition = header("content-disposition");
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    Download {
        status,
        content_type,
        disposition,
        bytes: bytes.to_vec(),
    }
}

async fn seed_tenant(db: &PgPool, slug: &str) -> Uuid {
    let tenant = Uuid::new_v4();
    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, $2, $3)")
        .bind(tenant)
        .bind(slug)
        .bind(slug)
        .execute(db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO org.companies (tenant_id, name, country_code) VALUES ($1, $2, 'IN')")
        .bind(tenant)
        .bind(format!("{} Ltd", slug))
        .execute(db)
        .await
        .unwrap();
    tenant
}

/// Seeds one run plus a payslip (with component items) for `employee`.
async fn seed_payslip(db: &PgPool, tenant: Uuid, employee: Uuid, year: i32, month: i32) -> Uuid {
    let period: Uuid = sqlx::query_scalar(
        "INSERT INTO payroll.periods (tenant_id, year, month) VALUES ($1,$2,$3) RETURNING id",
    )
    .bind(tenant)
    .bind(year)
    .bind(month)
    .fetch_one(db)
    .await
    .unwrap();
    let run: Uuid = sqlx::query_scalar(
        "INSERT INTO payroll.runs (tenant_id, period_id) VALUES ($1,$2) RETURNING id",
    )
    .bind(tenant)
    .bind(period)
    .fetch_one(db)
    .await
    .unwrap();
    let payslip: Uuid = sqlx::query_scalar(
        r#"INSERT INTO payroll.payslips
           (tenant_id, run_id, employee_id, period_year, period_month, gross, deductions, net, currency)
           VALUES ($1,$2,$3,$4,$5,5000.00,600.00,4400.00,'INR') RETURNING id"#,
    )
    .bind(tenant)
    .bind(run)
    .bind(employee)
    .bind(year)
    .bind(month)
    .fetch_one(db)
    .await
    .unwrap();
    for (code, name, kind, amount) in [
        ("BASIC", "Basic salary", "earning", "4000.00"),
        ("HRA", "House rent allowance", "earning", "1000.00"),
        ("PF", "Provident fund", "deduction", "600.00"),
    ] {
        sqlx::query(
            r#"INSERT INTO payroll.items
               (tenant_id, run_id, employee_id, component_code, component_name, kind, amount)
               VALUES ($1,$2,$3,$4,$5,$6,$7)"#,
        )
        .bind(tenant)
        .bind(run)
        .bind(employee)
        .bind(code)
        .bind(name)
        .bind(kind)
        .bind(amount.parse::<rust_decimal::Decimal>().unwrap())
        .execute(db)
        .await
        .unwrap();
    }
    payslip
}

fn assert_pdf(download: &Download, period: &str) {
    assert_eq!(download.status, StatusCode::OK);
    assert_eq!(download.content_type, "application/pdf");
    assert_eq!(
        download.disposition,
        format!("attachment; filename=\"payslip-{period}.pdf\"")
    );
    assert!(
        download.bytes.starts_with(b"%PDF-"),
        "missing PDF magic bytes"
    );
    let tail = &download.bytes[download.bytes.len().saturating_sub(32)..];
    assert!(
        tail.windows(5).any(|window| window == b"%%EOF"),
        "missing PDF trailer"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn payslip_pdf_is_authorized_and_self_scoped(db: PgPool) {
    let tenant = seed_tenant(&db, "pdf-a").await;
    let other_tenant = seed_tenant(&db, "pdf-b").await;

    let employee = Uuid::new_v4();
    let colleague = Uuid::new_v4();
    let employee_user = Uuid::new_v4();
    let admin_user = Uuid::new_v4();
    let outsider_user = Uuid::new_v4();

    let own = seed_payslip(&db, tenant, employee, 2026, 11).await;
    let colleagues = seed_payslip(&db, tenant, colleague, 2026, 12).await;
    let foreign = seed_payslip(&db, other_tenant, employee, 2026, 11).await;

    let employee_url = stub_employee_service(employee).await;
    let app = || {
        api::router_with_employee_url(
            db.clone(),
            jwt_config(),
            INTERNAL.into(),
            employee_url.clone(),
        )
    };

    let admin = token(tenant, admin_user, &["hr_manager"], &["payroll.view"]);
    let employee_token = token(tenant, employee_user, &["employee"], &["payroll.view"]);
    let no_permission = token(tenant, employee_user, &["employee"], &[]);
    let outsider = token(
        other_tenant,
        outsider_user,
        &["hr_manager"],
        &["payroll.view"],
    );

    // Tenant admin (elevated) downloads any payslip in the tenant.
    let pdf = download(
        app(),
        &format!("/api/v1/payroll/payslips/{own}/pdf"),
        &admin,
    )
    .await;
    assert_pdf(&pdf, "2026-11");

    // An employee downloads their own payslip...
    let pdf = download(
        app(),
        &format!("/api/v1/payroll/payslips/{own}/pdf"),
        &employee_token,
    )
    .await;
    assert_pdf(&pdf, "2026-11");

    // ...but not a colleague's.
    let response = download(
        app(),
        &format!("/api/v1/payroll/payslips/{colleagues}/pdf"),
        &employee_token,
    )
    .await;
    assert_eq!(response.status, StatusCode::FORBIDDEN);

    // Another tenant cannot see the payslip at all (lookup is tenant-scoped).
    let response = download(
        app(),
        &format!("/api/v1/payroll/payslips/{foreign}/pdf"),
        &admin,
    )
    .await;
    assert_eq!(response.status, StatusCode::NOT_FOUND);

    // ...while the payslip's own tenant administrator can.
    let pdf = download(
        app(),
        &format!("/api/v1/payroll/payslips/{foreign}/pdf"),
        &outsider,
    )
    .await;
    assert_pdf(&pdf, "2026-11");

    // Permission is enforced independently of the role.
    let response = download(
        app(),
        &format!("/api/v1/payroll/payslips/{own}/pdf"),
        &no_permission,
    )
    .await;
    assert_eq!(response.status, StatusCode::FORBIDDEN);

    // Unknown payslip id.
    let response = download(
        app(),
        &format!("/api/v1/payroll/payslips/{}/pdf", Uuid::new_v4()),
        &admin,
    )
    .await;
    assert_eq!(response.status, StatusCode::NOT_FOUND);
}
