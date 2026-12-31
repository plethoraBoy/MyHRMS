//! Database-backed billing tests: payment provider webhooks and tax config.

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode};
use hrms_organization::api;
use hrms_security::{JwtConfig, issue};
use serde_json::Value;
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

const INTERNAL_TOKEN: &str = "integration-internal-token";
const WEBHOOK_SECRET: &str = "test-payment-webhook-secret";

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

async fn send(
    app: Router,
    method: &str,
    uri: &str,
    token: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(uri)
        .header("content-type", "application/json")
        .header("authorization", format!("Bearer {token}"))
        .body(
            body.map(|b| Body::from(b.to_string()))
                .unwrap_or_else(Body::empty),
        )
        .unwrap();
    let response = app.oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

async fn send_raw(
    app: Router,
    method: &str,
    uri: &str,
    headers: &[(&str, &str)],
    body: Body,
) -> (StatusCode, Vec<u8>) {
    let mut builder = Request::builder().method(method).uri(uri);
    for (name, value) in headers {
        builder = builder.header(*name, *value);
    }
    let response = app.oneshot(builder.body(body).unwrap()).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (status, bytes.to_vec())
}

/// PAYMENT_WEBHOOK_SECRET is process-global; serialise the tests that touch it.
static ENV_LOCK: std::sync::OnceLock<tokio::sync::Mutex<()>> = std::sync::OnceLock::new();

async fn env_lock() -> tokio::sync::MutexGuard<'static, ()> {
    ENV_LOCK
        .get_or_init(|| tokio::sync::Mutex::new(()))
        .lock()
        .await
}

fn hmac_sha256(key: &[u8], message: &[u8]) -> [u8; 32] {
    const BLOCK: usize = 64;
    let mut block = [0u8; BLOCK];
    if key.len() > BLOCK {
        block[..32].copy_from_slice(&Sha256::digest(key));
    } else {
        block[..key.len()].copy_from_slice(key);
    }
    let mut inner = Sha256::new();
    inner.update(block.map(|byte| byte ^ 0x36));
    inner.update(message);
    let inner_digest = inner.finalize();
    let mut outer = Sha256::new();
    outer.update(block.map(|byte| byte ^ 0x5c));
    outer.update(inner_digest);
    let digest = outer.finalize();
    let mut result = [0u8; 32];
    result.copy_from_slice(&digest);
    result
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn sign(body: &str) -> String {
    hex(&hmac_sha256(WEBHOOK_SECRET.as_bytes(), body.as_bytes()))
}

async fn seed_invoice(db: &PgPool, tenant: Uuid, amount: &str) -> i64 {
    sqlx::query_scalar(
        "INSERT INTO shared.subscription_invoices (tenant_id, plan, amount, currency, status) \
         VALUES ($1, 'standard', $2::numeric, 'INR', 'issued') RETURNING number",
    )
    .bind(tenant)
    .bind(amount)
    .fetch_one(db)
    .await
    .unwrap()
}

#[sqlx::test(migrations = "../../migrations")]
async fn webhook_is_refused_when_no_provider_is_configured(db: PgPool) {
    let _guard = env_lock().await;
    // SAFETY: the env lock serialises every test in this binary that mutates it.
    unsafe { std::env::remove_var("PAYMENT_WEBHOOK_SECRET") };
    let body = r#"{"event_id":"evt-1","type":"invoice.paid","invoice_number":1}"#;
    let signature = sign(body);
    let (status, bytes) = send_raw(
        app(db),
        "POST",
        "/api/v1/platform/billing/webhooks/stripe",
        &[
            ("content-type", "application/json"),
            ("x-webhook-signature", &signature),
        ],
        Body::from(body),
    )
    .await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    let body: Value = serde_json::from_slice(&bytes).unwrap();
    assert!(
        body["error"]["message"]
            .as_str()
            .unwrap()
            .contains("not configured"),
        "{body}"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn webhook_rejects_missing_or_bad_signatures(db: PgPool) {
    let _guard = env_lock().await;
    // SAFETY: see webhook_is_refused_when_no_provider_is_configured.
    unsafe { std::env::set_var("PAYMENT_WEBHOOK_SECRET", WEBHOOK_SECRET) };
    let body = r#"{"event_id":"evt-bad","type":"invoice.paid","invoice_number":1}"#;
    for headers in [
        vec![("content-type", "application/json")],
        vec![
            ("content-type", "application/json"),
            ("x-webhook-signature", "deadbeef"),
        ],
        vec![
            ("content-type", "application/json"),
            ("x-webhook-signature", "not-hex"),
        ],
    ] {
        let (status, _) = send_raw(
            app(db.clone()),
            "POST",
            "/api/v1/platform/billing/webhooks/stripe",
            &headers,
            Body::from(body),
        )
        .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{headers:?}");
    }
    // SAFETY: see webhook_is_refused_when_no_provider_is_configured.
    unsafe { std::env::remove_var("PAYMENT_WEBHOOK_SECRET") };
}

#[sqlx::test(migrations = "../../migrations")]
async fn webhook_processes_once_and_a_replay_is_a_noop(db: PgPool) {
    let _guard = env_lock().await;
    // SAFETY: see webhook_is_refused_when_no_provider_is_configured.
    unsafe { std::env::set_var("PAYMENT_WEBHOOK_SECRET", WEBHOOK_SECRET) };
    let tenant = seed_tenant(&db, "webhook-co").await;
    let number = seed_invoice(&db, tenant, "250.00").await;
    let body = format!(
        r#"{{"event_id":"evt-abc","type":"payment.succeeded","invoice_number":{number},"amount":"250.00","currency":"INR","provider_reference":"txn-abc"}}"#
    );
    let signature = sign(&body);

    for attempt in 0..2 {
        let (status, bytes) = send_raw(
            app(db.clone()),
            "POST",
            "/api/v1/platform/billing/webhooks/stripe",
            &[
                ("content-type", "application/json"),
                ("x-webhook-signature", &signature),
            ],
            Body::from(body.clone()),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "attempt {attempt}");
        let response: Value = serde_json::from_slice(&bytes).unwrap();
        if attempt == 0 {
            assert_eq!(response["data"]["status"], "processed", "{response}");
        } else {
            assert_eq!(response["data"]["status"], "duplicate", "{response}");
        }
    }

    let invoice_id: Uuid =
        sqlx::query_scalar("SELECT id FROM shared.subscription_invoices WHERE number = $1")
            .bind(number)
            .fetch_one(&db)
            .await
            .unwrap();
    let payments: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM shared.subscription_payments WHERE invoice_id = $1",
    )
    .bind(invoice_id)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(payments, 1, "a replay must not double-book the payment");
    let status: String =
        sqlx::query_scalar("SELECT status FROM shared.subscription_invoices WHERE id = $1")
            .bind(invoice_id)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(status, "paid");
    let events: i64 = sqlx::query_scalar("SELECT count(*) FROM shared.payment_webhook_events")
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(events, 1);
    // SAFETY: see webhook_is_refused_when_no_provider_is_configured.
    unsafe { std::env::remove_var("PAYMENT_WEBHOOK_SECRET") };
}

#[sqlx::test(migrations = "../../migrations")]
async fn tax_percent_setting_is_validated(db: PgPool) {
    let platform = seed_tenant(&db, "platform").await;
    let admin = token(platform, &["super_admin"], &["*"]);
    for bad in ["51", "-1", "abc", "12.345"] {
        let (status, _) = send(
            app(db.clone()),
            "PUT",
            "/api/v1/platform/settings/billing.tax_percent",
            &admin,
            Some(serde_json::json!({ "value": bad })),
        )
        .await;
        assert_eq!(
            status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{bad} must be rejected"
        );
    }
    let (status, _) = send(
        app(db.clone()),
        "PUT",
        "/api/v1/platform/settings/billing.tax_percent",
        &admin,
        Some(serde_json::json!({ "value": "18" })),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, body) = send(app(db), "GET", "/api/v1/platform/settings", &admin, None).await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        body["data"]
            .as_array()
            .unwrap()
            .iter()
            .any(|row| row["key"] == "billing.tax_percent" && row["value"] == "18"),
        "{body}"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn invoice_totals_include_tax_and_export_has_the_tax_columns(db: PgPool) {
    let platform = seed_tenant(&db, "platform").await;
    let customer = seed_tenant(&db, "customer-co").await;
    let admin = token(platform, &["super_admin"], &["*"]);
    sqlx::query(
        "INSERT INTO shared.platform_settings (key, value) VALUES ('billing.tax_percent','18'), ('billing.tax_label','GST') \
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
    )
    .execute(&db)
    .await
    .unwrap();

    let (status, body) = send(
        app(db.clone()),
        "POST",
        "/api/v1/platform/invoices",
        &admin,
        Some(serde_json::json!({
            "tenant_id": customer,
            "plan": "standard",
            "amount": "1000.00",
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["data"]["subtotal"], "1000.00");
    assert_eq!(body["data"]["tax_percent"], "18.00");
    assert_eq!(body["data"]["tax_label"], "GST");
    assert_eq!(body["data"]["tax_amount"], "180.00");
    assert_eq!(body["data"]["amount"], "1180.00");

    let authorization = format!("Bearer {admin}");
    let (status, bytes) = send_raw(
        app(db),
        "GET",
        "/api/v1/platform/invoices/export",
        &[("authorization", &authorization)],
        Body::empty(),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let csv = String::from_utf8(bytes).unwrap();
    let header = csv.lines().next().unwrap();
    for column in [
        "subtotal",
        "tax_percent",
        "tax_label",
        "tax_amount",
        "total",
    ] {
        assert!(header.contains(column), "missing {column}: {header}");
    }
    assert!(
        csv.contains("1000.00,18.00,GST,180.00,1180.00"),
        "tax values missing from export: {csv}"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn invoice_without_tax_configuration_is_unchanged(db: PgPool) {
    let platform = seed_tenant(&db, "platform").await;
    let customer = seed_tenant(&db, "customer-co").await;
    let admin = token(platform, &["super_admin"], &["*"]);
    let (status, body) = send(
        app(db),
        "POST",
        "/api/v1/platform/invoices",
        &admin,
        Some(serde_json::json!({
            "tenant_id": customer,
            "plan": "standard",
            "amount": "1000.00",
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["data"]["amount"], "1000.00");
    assert_eq!(body["data"]["subtotal"], "1000.00");
    assert_eq!(body["data"]["tax_percent"], "0.00");
    assert_eq!(body["data"]["tax_amount"], "0.00");
}
