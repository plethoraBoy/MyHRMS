//! Database-backed tests for the payroll run journal export.

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode};
use hrms_security::{JwtConfig, issue};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

fn jwt_config() -> JwtConfig {
    JwtConfig {
        secret: "integration-test-secret-at-least-32b".into(),
        issuer: "hrms-test".into(),
    }
}

fn app(db: PgPool) -> Router {
    hrms_payroll::api::router(db, jwt_config(), "integration-internal-token".into())
}

fn token(tenant: Uuid, user: Uuid, perms: &[&str]) -> String {
    issue(
        &jwt_config(),
        user,
        tenant,
        vec!["hr_manager".into()],
        perms.iter().map(|p| p.to_string()).collect(),
        0,
        900,
    )
    .unwrap()
}

/// Returns (status, content-type, body).
async fn get(app: Router, uri: &str, token: &str) -> (StatusCode, String, String) {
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
    let content_type = response
        .headers()
        .get("content-type")
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_string();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (
        status,
        content_type,
        String::from_utf8_lossy(&bytes).into_owned(),
    )
}

async fn seed_tenant(db: &PgPool, slug: &str) -> (Uuid, Uuid) {
    let tenant: Uuid =
        sqlx::query_scalar("INSERT INTO org.tenants (name, slug) VALUES ($1, $1) RETURNING id")
            .bind(slug)
            .fetch_one(db)
            .await
            .unwrap();
    let user = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO auth.users (id, tenant_id, email, full_name, password_hash) \
         VALUES ($1, $2, $3, 'User', 'hash')",
    )
    .bind(user)
    .bind(tenant)
    .bind(format!("{slug}@example.local"))
    .execute(db)
    .await
    .unwrap();
    (tenant, user)
}

async fn seed_run(db: &PgPool, tenant: Uuid, year: i32, month: i32) -> Uuid {
    let period: Uuid = sqlx::query_scalar(
        "INSERT INTO payroll.periods (tenant_id, year, month) VALUES ($1, $2, $3) RETURNING id",
    )
    .bind(tenant)
    .bind(year)
    .bind(month)
    .fetch_one(db)
    .await
    .unwrap();
    sqlx::query_scalar(
        "INSERT INTO payroll.runs (tenant_id, period_id) VALUES ($1, $2) RETURNING id",
    )
    .bind(tenant)
    .bind(period)
    .fetch_one(db)
    .await
    .unwrap()
}

async fn seed_payslip(
    db: &PgPool,
    tenant: Uuid,
    run: Uuid,
    gross: &str,
    deductions: &str,
    net: &str,
    currency: &str,
) {
    sqlx::query(
        r#"INSERT INTO payroll.payslips
               (tenant_id, run_id, employee_id, period_year, period_month, gross, deductions, net, currency)
           VALUES ($1,$2,$3,2026,11,$4,$5,$6,$7)"#,
    )
    .bind(tenant)
    .bind(run)
    .bind(Uuid::new_v4())
    .bind(gross.parse::<rust_decimal::Decimal>().unwrap())
    .bind(deductions.parse::<rust_decimal::Decimal>().unwrap())
    .bind(net.parse::<rust_decimal::Decimal>().unwrap())
    .bind(currency)
    .execute(db)
    .await
    .unwrap();
}

#[sqlx::test(migrations = "../../migrations")]
async fn run_journal_exports_balanced_double_entry_rows(db: PgPool) {
    let (tenant, user) = seed_tenant(&db, "acme").await;
    let run = seed_run(&db, tenant, 2026, 11).await;
    seed_payslip(&db, tenant, run, "5000.00", "600.00", "4400.00", "INR").await;
    seed_payslip(&db, tenant, run, "2500.00", "300.00", "2200.00", "INR").await;

    let hr = token(tenant, user, &["payroll.view"]);
    let (status, content_type, csv) = get(
        app(db),
        &format!("/api/v1/payroll/runs/{run}/journal.csv"),
        &hr,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{csv}");
    assert_eq!(content_type, "text/csv; charset=utf-8");
    let rows: Vec<&str> = csv.lines().collect();
    assert_eq!(
        rows[0],
        "entry_date,document_number,account_code,account_name,description,debit,credit,currency,source"
    );
    assert_eq!(rows.len(), 4, "header + 3 journal rows: {csv}");
    assert!(
        csv.contains("2026-11-30,PAYROLL-2026-11,5000,Salaries & Wages Expense,"),
        "{csv}"
    );
    assert!(csv.contains(",7500.00,0.00,INR,payroll_run"), "{csv}");
    assert!(csv.contains(",2100,Statutory Payables,"), "{csv}");
    assert!(csv.contains(",0.00,900.00,INR,payroll_run"), "{csv}");
    assert!(csv.contains(",2110,Net Pay Payable,"), "{csv}");
    assert!(csv.contains(",0.00,6600.00,INR,payroll_run"), "{csv}");
}

#[sqlx::test(migrations = "../../migrations")]
async fn run_journal_requires_permission_and_tenant_scope(db: PgPool) {
    let (tenant, user) = seed_tenant(&db, "acme").await;
    let (other, other_user) = seed_tenant(&db, "other").await;
    let run = seed_run(&db, tenant, 2026, 11).await;
    seed_payslip(&db, tenant, run, "1000.00", "100.00", "900.00", "INR").await;

    // Without payroll.view.
    let nobody = token(tenant, user, &[]);
    let (status, _, _) = get(
        app(db.clone()),
        &format!("/api/v1/payroll/runs/{run}/journal.csv"),
        &nobody,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Another tenant cannot see my run.
    let outsider = token(other, other_user, &["payroll.view"]);
    let (status, _, _) = get(
        app(db.clone()),
        &format!("/api/v1/payroll/runs/{run}/journal.csv"),
        &outsider,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Unknown run id.
    let hr = token(tenant, user, &["payroll.view"]);
    let (status, _, _) = get(
        app(db),
        &format!("/api/v1/payroll/runs/{}/journal.csv", Uuid::new_v4()),
        &hr,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[sqlx::test(migrations = "../../migrations")]
async fn run_journal_refuses_inconsistent_or_mixed_currency_payslips(db: PgPool) {
    let (tenant, user) = seed_tenant(&db, "acme").await;
    let hr = token(tenant, user, &["payroll.view"]);

    let unbalanced = seed_run(&db, tenant, 2026, 10).await;
    seed_payslip(&db, tenant, unbalanced, "100.00", "70.00", "20.00", "INR").await;
    let (status, _, body) = get(
        app(db.clone()),
        &format!("/api/v1/payroll/runs/{unbalanced}/journal.csv"),
        &hr,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");

    let mixed = seed_run(&db, tenant, 2026, 9).await;
    seed_payslip(&db, tenant, mixed, "100.00", "10.00", "90.00", "INR").await;
    seed_payslip(&db, tenant, mixed, "100.00", "10.00", "90.00", "USD").await;
    let (status, _, body) = get(
        app(db),
        &format!("/api/v1/payroll/runs/{mixed}/journal.csv"),
        &hr,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
}
