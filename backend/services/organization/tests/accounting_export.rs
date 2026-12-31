//! Database-backed tests for the accounting/ERP journal export.

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode};
use hrms_organization::api;
use hrms_security::{JwtConfig, issue};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

const INTERNAL_TOKEN: &str = "integration-internal-token";

fn jwt_config() -> JwtConfig {
    JwtConfig {
        secret: "integration-test-secret-at-least-32b".into(),
        issuer: "hrms-test".into(),
    }
}

fn app(db: PgPool) -> Router {
    api::router(db, jwt_config(), INTERNAL_TOKEN.into())
}

async fn seed_tenant(db: &PgPool, slug: &str) -> Uuid {
    sqlx::query_scalar("INSERT INTO org.tenants (name, slug) VALUES ($1, $1) RETURNING id")
        .bind(slug)
        .fetch_one(db)
        .await
        .unwrap()
}

fn token(tenant: Uuid, roles: &[&str], perms: &[&str]) -> String {
    issue(
        &jwt_config(),
        Uuid::new_v4(),
        tenant,
        roles.iter().map(|r| r.to_string()).collect(),
        perms.iter().map(|p| p.to_string()).collect(),
        0,
        900,
    )
    .unwrap()
}

/// Returns (status, content-type, body).
async fn get(app: Router, uri: &str, token: Option<&str>) -> (StatusCode, String, String) {
    let mut builder = Request::builder().uri(uri);
    if let Some(token) = token {
        builder = builder.header("authorization", format!("Bearer {token}"));
    }
    let response = app
        .oneshot(builder.body(Body::empty()).unwrap())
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

/// Inserts an invoice dated 2026-01-15 with an 18% GST breakdown.
async fn seed_invoice(db: &PgPool, tenant: Uuid, status: &str) -> (Uuid, i64) {
    sqlx::query_as(
        r#"INSERT INTO shared.subscription_invoices
               (tenant_id, plan, amount, subtotal, tax_percent, tax_amount, tax_label, currency, status, created_at)
           VALUES ($1, 'standard', 1180.00, 1000.00, 18.00, 180.00, 'GST', 'INR', $2,
                   '2026-01-15 10:00:00+00')
           RETURNING id, number"#,
    )
    .bind(tenant)
    .bind(status)
    .fetch_one(db)
    .await
    .unwrap()
}

async fn seed_payment(db: &PgPool, tenant: Uuid, invoice: Uuid, status: &str) {
    sqlx::query(
        r#"INSERT INTO shared.subscription_payments
               (tenant_id, invoice_id, provider, provider_txn, amount, currency, status, created_at)
           VALUES ($1, $2, 'stripe', $3, 1180.00, 'INR', $4, '2026-01-20 10:00:00+00')"#,
    )
    .bind(tenant)
    .bind(invoice)
    .bind(format!("txn-{status}"))
    .bind(status)
    .execute(db)
    .await
    .unwrap();
}

fn platform_admin(db_tenant: Uuid) -> String {
    token(db_tenant, &["super_admin"], &["*"])
}

#[sqlx::test(migrations = "../../migrations")]
async fn journal_export_has_double_entry_rows_for_invoices_and_payments(db: PgPool) {
    let platform = seed_tenant(&db, "platform").await;
    let customer = seed_tenant(&db, "Acme").await;
    let admin = platform_admin(platform);
    let (invoice, number) = seed_invoice(&db, customer, "issued").await;
    seed_payment(&db, customer, invoice, "recorded").await;

    let (status, content_type, csv) = get(
        app(db),
        "/api/v1/platform/accounting/export?from=2026-01-01&to=2026-01-31&format=csv",
        Some(&admin),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{csv}");
    assert_eq!(content_type, "text/csv; charset=utf-8");
    let rows: Vec<&str> = csv.lines().collect();
    assert_eq!(
        rows[0],
        "entry_date,document_number,account_code,account_name,description,debit,credit,currency,tax_amount,source"
    );
    // Invoice: 3 rows. Payment: 2 rows.
    assert_eq!(rows.len(), 6, "{csv}");
    assert!(
        csv.contains(&format!(
            "2026-01-15,INV-{number},1100,Accounts Receivable,Invoice INV-{number} - standard plan for Acme,1180.00,0.00,INR,0.00,subscription_invoice"
        )),
        "{csv}"
    );
    assert!(
        csv.contains(&format!(",INV-{number},4000,Subscription Revenue,")),
        "{csv}"
    );
    assert!(
        csv.contains(&format!(",INV-{number},2200,Tax Payable,Tax on INV-{number} (GST),0.00,180.00,INR,180.00,subscription_invoice")),
        "{csv}"
    );
    assert!(csv.contains(",1010,Bank,"), "{csv}");
    assert!(
        csv.contains(",1100,Accounts Receivable,Payment PMT-"),
        "{csv}"
    );
    assert!(
        csv.contains(",0.00,1180.00,INR,0.00,subscription_payment"),
        "{csv}"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn journal_export_only_includes_the_requested_period(db: PgPool) {
    let platform = seed_tenant(&db, "platform").await;
    let customer = seed_tenant(&db, "Acme").await;
    let admin = platform_admin(platform);
    seed_invoice(&db, customer, "issued").await;

    let (status, _, csv) = get(
        app(db),
        "/api/v1/platform/accounting/export?from=2026-02-01&to=2026-02-28",
        Some(&admin),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(csv.lines().count(), 1, "header only: {csv}");
}

#[sqlx::test(migrations = "../../migrations")]
async fn journal_export_skips_draft_void_invoices_and_unrecorded_payments(db: PgPool) {
    let platform = seed_tenant(&db, "platform").await;
    let customer = seed_tenant(&db, "Acme").await;
    let admin = platform_admin(platform);
    seed_invoice(&db, customer, "draft").await;
    seed_invoice(&db, customer, "void").await;
    let (invoice, _) = seed_invoice(&db, customer, "issued").await;
    seed_payment(&db, customer, invoice, "failed").await;

    let (status, _, csv) = get(
        app(db),
        "/api/v1/platform/accounting/export?from=2026-01-01&to=2026-01-31",
        Some(&admin),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(csv.lines().count(), 4, "header + one issued invoice: {csv}");
    assert!(!csv.contains("PMT-"), "{csv}");
}

#[sqlx::test(migrations = "../../migrations")]
async fn journal_export_requires_a_platform_admin(db: PgPool) {
    let platform = seed_tenant(&db, "platform").await;
    let customer = seed_tenant(&db, "Acme").await;
    let uri = "/api/v1/platform/accounting/export?from=2026-01-01&to=2026-01-31";
    // Unauthenticated.
    let (status, _, _) = get(app(db.clone()), uri, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    // A customer tenant's own super admin is not the platform operator.
    let outsider = token(customer, &["super_admin"], &["*"]);
    let (status, _, _) = get(app(db.clone()), uri, Some(&outsider)).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    // A platform user without the super_admin platform gate.
    let viewer = token(platform, &["viewer"], &["platform.billing.view"]);
    let (status, _, _) = get(app(db), uri, Some(&viewer)).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[sqlx::test(migrations = "../../migrations")]
async fn journal_export_validates_the_period_and_format(db: PgPool) {
    let platform = seed_tenant(&db, "platform").await;
    let admin = platform_admin(platform);
    for uri in [
        "/api/v1/platform/accounting/export",
        "/api/v1/platform/accounting/export?from=2026-01-01",
        "/api/v1/platform/accounting/export?from=2026-01-01&to=2026-01-31&format=xlsx",
        "/api/v1/platform/accounting/export?from=2026-02-01&to=2026-01-31",
        "/api/v1/platform/accounting/export?from=nope&to=2026-01-31",
    ] {
        let (status, _, body) = get(app(db.clone()), uri, Some(&admin)).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{uri}: {body}");
    }
}
