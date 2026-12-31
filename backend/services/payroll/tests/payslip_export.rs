//! Database-backed test for the payroll run CSV register export.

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
    let disposition = response
        .headers()
        .get("content-disposition")
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_string();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (
        status,
        format!("{content_type}|{disposition}"),
        String::from_utf8_lossy(&bytes).to_string(),
    )
}

#[sqlx::test(migrations = "../../migrations")]
async fn run_register_exports_csv_with_totals(db: PgPool) {
    let tenant = Uuid::new_v4();
    let other = Uuid::new_v4();
    for (id, slug) in [(tenant, "pay-a"), (other, "pay-b")] {
        sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, $2, $2)")
            .bind(id)
            .bind(slug)
            .execute(&db)
            .await
            .unwrap();
    }
    let user = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO auth.users (id, tenant_id, email, full_name, password_hash) \
         VALUES ($1, $2, 'pay@pay-a.local', 'User', 'hash')",
    )
    .bind(user)
    .bind(tenant)
    .execute(&db)
    .await
    .unwrap();

    let period: Uuid = sqlx::query_scalar(
        "INSERT INTO payroll.periods (tenant_id, year, month) VALUES ($1, 2026, 11) RETURNING id",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .unwrap();
    let run: Uuid = sqlx::query_scalar(
        "INSERT INTO payroll.runs (tenant_id, period_id) VALUES ($1, $2) RETURNING id",
    )
    .bind(tenant)
    .bind(period)
    .fetch_one(&db)
    .await
    .unwrap();
    for (employee, gross, deductions, net) in [
        (Uuid::new_v4(), "5000.00", "600.00", "4400.00"),
        (Uuid::new_v4(), "2500.00", "300.00", "2200.00"),
    ] {
        sqlx::query(
            r#"INSERT INTO payroll.payslips
               (tenant_id, run_id, employee_id, period_year, period_month, gross, deductions, net, currency)
               VALUES ($1,$2,$3,2026,11,$4,$5,$6,'INR')"#,
        )
        .bind(tenant)
        .bind(run)
        .bind(employee)
        .bind(gross.parse::<rust_decimal::Decimal>().unwrap())
        .bind(deductions.parse::<rust_decimal::Decimal>().unwrap())
        .bind(net.parse::<rust_decimal::Decimal>().unwrap())
        .execute(&db)
        .await
        .unwrap();
    }

    let hr = token(tenant, user, &["payroll.view"]);
    let (status, _meta, body) = get(
        app(db.clone()),
        &format!("/api/v1/payroll/runs/{run}/payslips.csv"),
        &hr,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    // Same convention as the employee export: JSON envelope around CSV text.
    let payload: serde_json::Value = serde_json::from_str(&body).unwrap();
    let csv = payload["data"].as_str().unwrap().to_string();
    let lines: Vec<&str> = csv.lines().collect();
    assert_eq!(
        lines[0],
        "employee_id,period_year,period_month,gross,deductions,net,currency"
    );
    assert_eq!(lines.len(), 4, "header + 2 rows + totals");
    assert!(csv.contains(",2026,11,5000.00,600.00,4400.00,INR"));
    assert!(csv.contains(",2026,11,2500.00,300.00,2200.00,INR"));
    assert!(csv.contains("TOTAL,,,7500.00,900.00,6600.00,"));

    // Permission required.
    let nobody = token(tenant, user, &[]);
    let (status, _, _) = get(
        app(db.clone()),
        &format!("/api/v1/payroll/runs/{run}/payslips.csv"),
        &nobody,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Another tenant cannot export my run.
    let outsider_user = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO auth.users (id, tenant_id, email, full_name, password_hash) \
         VALUES ($1, $2, 'out@pay-b.local', 'Out', 'hash')",
    )
    .bind(outsider_user)
    .bind(other)
    .execute(&db)
    .await
    .unwrap();
    let outsider = token(other, outsider_user, &["payroll.view"]);
    let (status, _, _) = get(
        app(db.clone()),
        &format!("/api/v1/payroll/runs/{run}/payslips.csv"),
        &outsider,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}
