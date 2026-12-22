use axum::Json;
use axum::body::Bytes;
use axum::extract::{Extension, Path};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use chrono::{DateTime, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::AuthUser;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::FromRow;
use uuid::Uuid;

use super::*;

#[derive(Serialize, FromRow)]
pub(super) struct InvoiceRow {
    id: Uuid,
    number: i64,
    tenant_id: Uuid,
    organisation: String,
    plan: String,
    amount: String,
    subtotal: Option<String>,
    tax_percent: String,
    tax_label: String,
    tax_amount: String,
    currency: String,
    status: String,
    provider: String,
    reference: Option<String>,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct InvoiceBody {
    tenant_id: Uuid,
    plan: String,
    amount: String,
    #[serde(default = "default_currency")]
    currency: String,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    reference: Option<String>,
}

pub(super) fn default_currency() -> String {
    "INR".into()
}

#[derive(Serialize, FromRow)]
pub(super) struct ProductModuleRow {
    code: String,
    name: String,
    description: String,
    version: String,
    enabled: bool,
}

#[derive(Serialize, FromRow)]
pub(super) struct TenantModuleRow {
    tenant_id: Uuid,
    organisation: String,
    module_code: String,
    enabled: bool,
    limits: serde_json::Value,
    updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ModuleAssignmentBody {
    enabled: bool,
    #[serde(default)]
    limits: serde_json::Value,
}

pub(super) async fn list_invoices(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<InvoiceRow>>>> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, InvoiceRow>(
        r#"SELECT i.id, i.number, i.tenant_id, t.name AS organisation, i.plan, i.amount::text,
                  i.subtotal::text, i.tax_percent::text, i.tax_label, i.tax_amount::text,
                  i.currency, i.status, i.provider, i.reference, i.created_at
           FROM shared.subscription_invoices i
           JOIN org.tenants t ON t.id = i.tenant_id
           ORDER BY i.created_at DESC LIMIT 200"#,
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn create_invoice(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<InvoiceBody>,
) -> ApiResult<(StatusCode, Json<ApiResponse<InvoiceRow>>)> {
    require_platform(&user, &db).await?;
    let plan = non_empty(&body.plan, "plan")?.to_owned();
    let status = body
        .status
        .clone()
        .unwrap_or_else(|| "issued".into())
        .to_lowercase();
    if !["draft", "issued", "paid", "failed", "void"].contains(&status.as_str()) {
        return Err(ApiError::Validation("invalid invoice status".into()));
    }
    let subtotal: Decimal = body
        .amount
        .trim()
        .parse()
        .map_err(|_| ApiError::Validation("amount must be a number".into()))?;
    // The column is numeric(12,2): reject anything that would silently round
    // or overflow instead of storing a different amount than was entered.
    if subtotal < Decimal::ZERO
        || subtotal.round_dp(2) != subtotal
        || subtotal > max_invoice_amount()
    {
        return Err(ApiError::Validation(
            "amount must be a non-negative number with at most 2 decimal places".into(),
        ));
    }
    let currency = body.currency.trim().to_uppercase();
    if currency.len() != 3 || !currency.bytes().all(|b| b.is_ascii_alphabetic()) {
        return Err(ApiError::Validation(
            "currency must be a 3-letter code".into(),
        ));
    }
    // Tax comes from the platform settings; with no configuration it is 0%
    // and the stored total equals the entered amount (unchanged behaviour).
    let (tax_percent, tax_label) = billing_tax_config(&db).await?;
    let tax_amount = (subtotal * tax_percent / Decimal::from(100)).round_dp(2);
    let total = subtotal + tax_amount;
    if total > max_invoice_amount() {
        return Err(ApiError::Validation(
            "invoice total including tax exceeds the maximum amount".into(),
        ));
    }
    let id: Uuid = sqlx::query_scalar(
        r#"INSERT INTO shared.subscription_invoices
           (tenant_id, plan, amount, subtotal, tax_percent, tax_amount, tax_label, currency, status, provider, reference)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'manual', $10) RETURNING id"#,
    )
    .bind(body.tenant_id)
    .bind(&plan)
    .bind(total)
    .bind(subtotal)
    .bind(tax_percent)
    .bind(tax_amount)
    .bind(&tax_label)
    .bind(currency)
    .bind(&status)
    .bind(&body.reference)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    platform_audit(
        &db,
        user.user_id(),
        "platform.invoice.created",
        body.tenant_id,
        serde_json::json!({
            "invoice": id,
            "plan": plan,
            "status": status,
            "subtotal": subtotal.to_string(),
            "tax_percent": tax_percent.to_string(),
            "tax_amount": tax_amount.to_string(),
            "total": total.to_string(),
        }),
    )
    .await;
    let row = sqlx::query_as::<_, InvoiceRow>(
        r#"SELECT i.id, i.number, i.tenant_id, t.name AS organisation, i.plan, i.amount::text,
                  i.subtotal::text, i.tax_percent::text, i.tax_label, i.tax_amount::text,
                  i.currency, i.status, i.provider, i.reference, i.created_at
           FROM shared.subscription_invoices i
           JOIN org.tenants t ON t.id = i.tenant_id
           WHERE i.id = $1"#,
    )
    .bind(id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

#[derive(Debug, Deserialize)]
pub(super) struct InvoiceStatusBody {
    status: String,
}

/// Platform setting keys that hold the billing tax configuration.
pub(super) const TAX_PERCENT_KEY: &str = "billing.tax_percent";
pub(super) const TAX_LABEL_KEY: &str = "billing.tax_label";

fn max_invoice_amount() -> Decimal {
    Decimal::from(9_999_999_999i64) + Decimal::from(99) / Decimal::from(100)
}

/// Current tax configuration from the platform settings. Missing settings
/// mean 0% and no label, which keeps pre-tax invoicing unchanged.
pub(super) async fn billing_tax_config(db: &Db) -> ApiResult<(Decimal, String)> {
    let rows: Vec<(String, String)> =
        sqlx::query_as("SELECT key, value FROM shared.platform_settings WHERE key IN ($1, $2)")
            .bind(TAX_PERCENT_KEY)
            .bind(TAX_LABEL_KEY)
            .fetch_all(db)
            .await
            .map_err(map_db_error)?;
    let mut percent = Decimal::ZERO;
    let mut label = String::new();
    for (key, value) in rows {
        match key.as_str() {
            TAX_PERCENT_KEY => {
                percent = value.trim().parse().map_err(|_| {
                    ApiError::Validation("billing.tax_percent is not a valid number".into())
                })?;
                if percent < Decimal::ZERO || percent > Decimal::from(50) {
                    return Err(ApiError::Validation(
                        "billing.tax_percent must be between 0 and 50".into(),
                    ));
                }
            }
            TAX_LABEL_KEY => label = value.trim().to_owned(),
            _ => {}
        }
    }
    Ok((percent, label))
}

/// Rejects tax settings that would produce nonsense invoices. Applied by the
/// platform settings API on write so a bad value never reaches the database.
pub(super) fn validate_billing_setting(key: &str, value: &str) -> ApiResult<()> {
    let value = value.trim();
    match key {
        TAX_PERCENT_KEY => {
            let percent: Decimal = value.parse().map_err(|_| {
                ApiError::Validation("billing.tax_percent must be a number between 0 and 50".into())
            })?;
            if percent < Decimal::ZERO
                || percent > Decimal::from(50)
                || percent.round_dp(2) != percent
            {
                return Err(ApiError::Validation(
                    "billing.tax_percent must be between 0 and 50 with at most 2 decimal places"
                        .into(),
                ));
            }
        }
        TAX_LABEL_KEY
            if value.is_empty()
                || value.chars().count() > 32
                || value.chars().any(|c| c.is_control()) =>
        {
            return Err(ApiError::Validation(
                "billing.tax_label must be 1-32 printable characters".into(),
            ));
        }
        _ => {}
    }
    Ok(())
}

/// CSV export of the invoice ledger, including the tax breakdown.
pub(super) async fn export_invoices(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<impl IntoResponse> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, InvoiceRow>(
        r#"SELECT i.id, i.number, i.tenant_id, t.name AS organisation, i.plan, i.amount::text,
                  i.subtotal::text, i.tax_percent::text, i.tax_label, i.tax_amount::text,
                  i.currency, i.status, i.provider, i.reference, i.created_at
           FROM shared.subscription_invoices i
           JOIN org.tenants t ON t.id = i.tenant_id
           ORDER BY i.created_at DESC LIMIT 5000"#,
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let mut csv = String::from(
        "number,id,tenant_id,organisation,plan,subtotal,tax_percent,tax_label,tax_amount,total,currency,status,provider,reference,created_at\n",
    );
    for row in &rows {
        let subtotal = row.subtotal.clone().unwrap_or_else(|| row.amount.clone());
        csv.push_str(&format!(
            "{},{},{},{},{},{},{},{},{},{},{},{},{},{},{}\n",
            row.number,
            row.id,
            row.tenant_id,
            csv_field(&row.organisation),
            row.plan,
            subtotal,
            row.tax_percent,
            csv_field(&row.tax_label),
            row.tax_amount,
            row.amount,
            row.currency,
            row.status,
            row.provider,
            csv_field(row.reference.as_deref().unwrap_or("")),
            row.created_at.to_rfc3339(),
        ));
    }
    Ok((
        [(axum::http::header::CONTENT_TYPE, "text/csv; charset=utf-8")],
        csv,
    ))
}

fn csv_field(value: &str) -> String {
    if value.chars().any(|c| matches!(c, ',' | '"' | '\n' | '\r')) {
        format!("\"{}\"", value.replace('"', "\"\""))
    } else {
        value.to_owned()
    }
}

// ------------------------------------------------------- payment webhooks

const WEBHOOK_SIGNATURE_HEADER: &str = "x-webhook-signature";
const WEBHOOK_SECRET_ENV: &str = "PAYMENT_WEBHOOK_SECRET";
const HMAC_BLOCK_SIZE: usize = 64;

/// Documented minimal provider event. Providers that send more fields are
/// accepted (unknown fields are ignored); the signature covers the raw body.
#[derive(Debug, Deserialize)]
struct PaymentWebhookEvent {
    event_id: String,
    #[serde(rename = "type")]
    event_type: String,
    #[serde(default)]
    invoice_number: Option<serde_json::Value>,
    #[serde(default)]
    amount: Option<String>,
    #[serde(default)]
    currency: Option<String>,
    #[serde(default)]
    provider_reference: Option<String>,
}

fn webhook_secret() -> Option<String> {
    std::env::var(WEBHOOK_SECRET_ENV)
        .ok()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}

fn error_response(status: StatusCode, code: &str, message: &str) -> Response {
    (
        status,
        Json(serde_json::json!({ "error": { "code": code, "message": message } })),
    )
        .into_response()
}

/// HMAC-SHA256 (RFC 2104) built from `sha2`, which is already a dependency.
fn hmac_sha256(key: &[u8], message: &[u8]) -> [u8; 32] {
    let mut block = [0u8; HMAC_BLOCK_SIZE];
    if key.len() > HMAC_BLOCK_SIZE {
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

fn decode_hex(value: &str) -> Option<Vec<u8>> {
    if value.is_empty() || !value.len().is_multiple_of(2) {
        return None;
    }
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len() / 2);
    for pair in bytes.chunks(2) {
        let hi = (pair[0] as char).to_digit(16)?;
        let lo = (pair[1] as char).to_digit(16)?;
        out.push((hi * 16 + lo) as u8);
    }
    Some(out)
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn verify_webhook_signature(secret: &[u8], body: &[u8], signature: &str) -> bool {
    let signature = signature.trim();
    let signature = signature.strip_prefix("sha256=").unwrap_or(signature);
    match decode_hex(signature) {
        Some(provided) => constant_time_eq(&provided, &hmac_sha256(secret, body)),
        None => false,
    }
}

/// POST /api/v1/platform/billing/webhooks/{provider}
///
/// Public (no JWT): the provider is authenticated by the HMAC signature over
/// the raw body. Without PAYMENT_WEBHOOK_SECRET every event is refused with
/// 503 - an unverified event is never processed.
pub(super) async fn payment_webhook(
    Extension(db): Extension<Db>,
    Path(provider): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let Some(secret) = webhook_secret() else {
        return error_response(
            StatusCode::SERVICE_UNAVAILABLE,
            "SERVICE_UNAVAILABLE",
            "payment provider is not configured",
        );
    };
    let signature = headers
        .get(WEBHOOK_SIGNATURE_HEADER)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("");
    if !verify_webhook_signature(secret.as_bytes(), &body, signature) {
        return error_response(
            StatusCode::UNAUTHORIZED,
            "AUTH_REQUIRED",
            "invalid webhook signature",
        );
    }
    match process_payment_webhook(&db, &provider, &body).await {
        Ok(value) => (StatusCode::OK, Json(ApiResponse::new(value))).into_response(),
        Err(error) => error.into_response(),
    }
}

async fn process_payment_webhook(
    db: &Db,
    provider: &str,
    body: &[u8],
) -> ApiResult<serde_json::Value> {
    let provider = provider.trim().to_lowercase();
    if provider.is_empty()
        || provider.len() > 40
        || !provider
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err(ApiError::Validation("invalid payment provider".into()));
    }
    let event: PaymentWebhookEvent = serde_json::from_slice(body)
        .map_err(|_| ApiError::Validation("invalid webhook payload".into()))?;
    let event_id = event.event_id.trim().to_owned();
    if event_id.is_empty() || event_id.len() > 200 {
        return Err(ApiError::Validation("event_id is required".into()));
    }
    if !matches!(
        event.event_type.as_str(),
        "payment.succeeded" | "payment.failed" | "invoice.paid"
    ) {
        return Err(ApiError::Validation(
            "unsupported webhook event type".into(),
        ));
    }
    let number = match event.invoice_number.as_ref() {
        Some(serde_json::Value::Number(value)) => value.as_i64(),
        Some(serde_json::Value::String(value)) => value.trim().parse().ok(),
        _ => None,
    }
    .ok_or_else(|| ApiError::Validation("invoice_number is required".into()))?;
    let payload: serde_json::Value =
        serde_json::from_slice(body).unwrap_or(serde_json::Value::Null);
    let mut tx = db.begin().await.map_err(map_db_error)?;
    // Claim the event id first: a replay loses the insert and changes nothing.
    let claimed = sqlx::query(
        r#"INSERT INTO shared.payment_webhook_events (provider, event_id, event_type, payload)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (provider, event_id) DO NOTHING"#,
    )
    .bind(&provider)
    .bind(&event_id)
    .bind(&event.event_type)
    .bind(&payload)
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?
    .rows_affected();
    if claimed == 0 {
        tx.commit().await.map_err(map_db_error)?;
        return Ok(serde_json::json!({ "status": "duplicate", "event_id": event_id }));
    }
    let invoice: Option<(Uuid, Uuid, String, String, Decimal)> = sqlx::query_as(
        "SELECT id, tenant_id, status, currency, amount FROM shared.subscription_invoices WHERE number = $1 FOR UPDATE",
    )
    .bind(number)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let Some((invoice_id, tenant_id, _status, invoice_currency, invoice_amount)) = invoice else {
        return Err(ApiError::NotFound);
    };
    let currency = match event
        .currency
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        Some(value) => value.to_uppercase(),
        None => invoice_currency,
    };
    if currency.len() != 3 || !currency.bytes().all(|b| b.is_ascii_alphabetic()) {
        return Err(ApiError::Validation(
            "currency must be a 3-letter code".into(),
        ));
    }
    let amount = match event
        .amount
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        Some(raw) => {
            let amount: Decimal = raw
                .parse()
                .map_err(|_| ApiError::Validation("amount must be a number".into()))?;
            if amount <= Decimal::ZERO || amount.round_dp(2) != amount {
                return Err(ApiError::Validation(
                    "amount must be positive with at most 2 decimal places".into(),
                ));
            }
            Some(amount)
        }
        None => None,
    };
    let reference = event
        .provider_reference
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());

    match event.event_type.as_str() {
        "payment.succeeded" | "invoice.paid" => {
            let amount = amount.unwrap_or(invoice_amount);
            if amount <= Decimal::ZERO {
                return Err(ApiError::Validation("amount must be positive".into()));
            }
            sqlx::query(
                r#"INSERT INTO shared.subscription_payments
                       (tenant_id, invoice_id, provider, provider_txn, amount, currency, reference, status)
                   VALUES ($1, $2, $3, $4, $5, $6, $7, 'recorded')
                   ON CONFLICT (provider, provider_txn) WHERE provider_txn IS NOT NULL DO NOTHING"#,
            )
            .bind(tenant_id)
            .bind(invoice_id)
            .bind(&provider)
            .bind(reference)
            .bind(amount)
            .bind(&currency)
            .bind(reference)
            .execute(&mut *tx)
            .await
            .map_err(map_db_error)?;
            sqlx::query(
                "UPDATE shared.subscription_invoices
                 SET status = 'paid', paid_at = COALESCE(paid_at, now()), updated_at = now()
                 WHERE id = $1",
            )
            .bind(invoice_id)
            .execute(&mut *tx)
            .await
            .map_err(map_db_error)?;
        }
        "payment.failed" => {
            if let (Some(amount), Some(reference)) = (amount, reference) {
                sqlx::query(
                    r#"INSERT INTO shared.subscription_payments
                           (tenant_id, invoice_id, provider, provider_txn, amount, currency, reference, status)
                       VALUES ($1, $2, $3, $4, $5, $6, $7, 'failed')
                       ON CONFLICT (provider, provider_txn) WHERE provider_txn IS NOT NULL DO NOTHING"#,
                )
                .bind(tenant_id)
                .bind(invoice_id)
                .bind(&provider)
                .bind(reference)
                .bind(amount)
                .bind(&currency)
                .bind(reference)
                .execute(&mut *tx)
                .await
                .map_err(map_db_error)?;
            }
            // A failed attempt never downgrades an invoice already paid.
            sqlx::query(
                "UPDATE shared.subscription_invoices SET status = 'failed', updated_at = now()
                 WHERE id = $1 AND status <> 'paid'",
            )
            .bind(invoice_id)
            .execute(&mut *tx)
            .await
            .map_err(map_db_error)?;
        }
        _ => unreachable!("event type validated above"),
    }
    tx.commit().await.map_err(map_db_error)?;
    Ok(serde_json::json!({
        "status": "processed",
        "event_id": event_id,
        "event_type": event.event_type,
        "invoice_id": invoice_id,
        "invoice_number": number,
    }))
}

#[derive(Debug, Deserialize)]
pub(super) struct PaymentBody {
    amount: String,
    #[serde(default = "default_currency")]
    currency: String,
    #[serde(default)]
    provider: Option<String>,
    #[serde(default)]
    provider_txn: Option<String>,
    #[serde(default)]
    reference: Option<String>,
}

/// Transition an invoice. Marking it paid requires a recorded payment in the
/// same transaction — a status flip alone is not a payment.
pub(super) async fn update_invoice_status(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<InvoiceStatusBody>,
) -> ApiResult<Json<ApiResponse<InvoiceRow>>> {
    require_platform(&user, &db).await?;
    let status = body.status.to_lowercase();
    if !["draft", "issued", "paid", "failed", "void"].contains(&status.as_str()) {
        return Err(ApiError::Validation("invalid invoice status".into()));
    }
    if status == "paid" {
        return Err(ApiError::Validation(
            "record a payment to mark an invoice paid".into(),
        ));
    }
    let updated = sqlx::query(
        "UPDATE shared.subscription_invoices SET status = $2, updated_at = now() WHERE id = $1",
    )
    .bind(id)
    .bind(&status)
    .execute(&db)
    .await
    .map_err(map_db_error)?
    .rows_affected();
    if updated == 0 {
        return Err(ApiError::NotFound);
    }
    platform_audit(
        &db,
        user.user_id(),
        "platform.invoice.status",
        id,
        serde_json::json!({ "status": status }),
    )
    .await;
    invoice(user, Extension(db), Path(id)).await
}

/// Record a payment against an invoice and mark it paid atomically.
/// Idempotent on (provider, provider_txn) when a transaction id is supplied.
pub(super) async fn record_invoice_payment(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<PaymentBody>,
) -> ApiResult<Json<ApiResponse<InvoiceRow>>> {
    require_platform(&user, &db).await?;
    let amount: rust_decimal::Decimal = body
        .amount
        .trim()
        .parse()
        .map_err(|_| ApiError::Validation("amount must be a number".into()))?;
    if amount <= rust_decimal::Decimal::ZERO || amount.round_dp(2) != amount {
        return Err(ApiError::Validation(
            "amount must be positive with at most 2 decimal places".into(),
        ));
    }
    let currency = body.currency.trim().to_uppercase();
    if currency.len() != 3 || !currency.bytes().all(|b| b.is_ascii_alphabetic()) {
        return Err(ApiError::Validation(
            "currency must be a 3-letter code".into(),
        ));
    }
    let provider = body.provider.clone().unwrap_or_else(|| "manual".into());
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let tenant_id: Option<Uuid> = sqlx::query_scalar(
        "SELECT tenant_id FROM shared.subscription_invoices WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let tenant_id = tenant_id.ok_or(ApiError::NotFound)?;
    sqlx::query(
        r#"INSERT INTO shared.subscription_payments (tenant_id, invoice_id, provider, provider_txn, amount, currency, reference)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (provider, provider_txn) WHERE provider_txn IS NOT NULL DO NOTHING"#,
    )
    .bind(tenant_id)
    .bind(id)
    .bind(&provider)
    .bind(&body.provider_txn)
    .bind(amount)
    .bind(&currency)
    .bind(&body.reference)
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    sqlx::query("UPDATE shared.subscription_invoices SET status = 'paid', paid_at = now(), updated_at = now() WHERE id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    platform_audit(
        &db,
        user.user_id(),
        "platform.invoice.paid",
        id,
        serde_json::json!({ "amount": amount.to_string(), "provider": provider }),
    )
    .await;
    invoice(user, Extension(db), Path(id)).await
}

pub(super) async fn invoice(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<InvoiceRow>>> {
    require_platform(&user, &db).await?;
    let row = sqlx::query_as::<_, InvoiceRow>(
        r#"SELECT i.id, i.number, i.tenant_id, t.name AS organisation, i.plan, i.amount::text,
                  i.subtotal::text, i.tax_percent::text, i.tax_label, i.tax_amount::text,
                  i.currency, i.status, i.provider, i.reference, i.created_at
           FROM shared.subscription_invoices i
           JOIN org.tenants t ON t.id = i.tenant_id
           WHERE i.id = $1"#,
    )
    .bind(id)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(row)))
}

pub(super) async fn list_product_modules(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<ProductModuleRow>>>> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, ProductModuleRow>(
        "SELECT code, name, description, version, enabled FROM shared.product_modules ORDER BY code",
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn set_module_enabled(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(code): Path<String>,
    Json(body): Json<ModuleAssignmentBody>,
) -> ApiResult<StatusCode> {
    require_platform(&user, &db).await?;
    let affected = sqlx::query("UPDATE shared.product_modules SET enabled = $2 WHERE code = $1")
        .bind(&code)
        .bind(body.enabled)
        .execute(&db)
        .await
        .map_err(map_db_error)?
        .rows_affected();
    if affected == 0 {
        return Err(ApiError::NotFound);
    }
    platform_audit(
        &db,
        user.user_id(),
        "platform.module.updated",
        user.tenant_id(),
        serde_json::json!({ "code": code, "enabled": body.enabled }),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

pub(super) async fn list_tenant_module_assignments(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<TenantModuleRow>>>> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, TenantModuleRow>(
        r#"SELECT a.tenant_id, t.name AS organisation, a.module_code, a.enabled, a.limits, a.updated_at
           FROM shared.tenant_module_assignments a
           JOIN org.tenants t ON t.id = a.tenant_id
           ORDER BY t.name, a.module_code LIMIT 500"#,
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn set_tenant_module_assignment(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path((tenant_id, code)): Path<(Uuid, String)>,
    Json(body): Json<ModuleAssignmentBody>,
) -> ApiResult<StatusCode> {
    require_platform(&user, &db).await?;
    if body.enabled {
        // Enabling validates the marketplace contract: the module must exist,
        // be published, declare a backend service, and have every dependency
        // already enabled for this tenant (directly or via its plan).
        let module: Option<(String, Option<String>, serde_json::Value)> = sqlx::query_as(
            "SELECT lifecycle, backend_service, dependencies FROM shared.product_modules WHERE code = $1",
        )
        .bind(&code)
        .fetch_optional(&db)
        .await
        .map_err(map_db_error)?;
        let (lifecycle, backend_service, dependencies) = module.ok_or(ApiError::NotFound)?;
        if !matches!(lifecycle.as_str(), "published" | "active" | "deployed") {
            return Err(ApiError::Conflict(format!(
                "module {code} is not published (lifecycle: {lifecycle})"
            )));
        }
        if backend_service.as_deref().unwrap_or("").trim().is_empty() {
            return Err(ApiError::Conflict(format!(
                "module {code} declares no backend service"
            )));
        }
        if let Some(deps) = dependencies.as_array() {
            for dep in deps {
                let Some(dep_code) = dep.as_str() else {
                    continue;
                };
                let dep_enabled =
                    hrms_database::evaluate_module_entitlement(&db, tenant_id, dep_code).await?;
                if !dep_enabled {
                    return Err(ApiError::Conflict(format!(
                        "dependency {dep_code} of module {code} is not enabled for this tenant"
                    )));
                }
            }
        }
    }
    sqlx::query(
        r#"INSERT INTO shared.tenant_module_assignments (tenant_id, module_code, enabled, limits, source)
           VALUES ($1, $2, $3, $4, 'explicit')
           ON CONFLICT (tenant_id, module_code) DO UPDATE
           SET enabled = EXCLUDED.enabled, limits = EXCLUDED.limits, source = 'explicit', updated_at = now()"#,
    )
    .bind(tenant_id)
    .bind(&code)
    .bind(body.enabled)
    .bind(&body.limits)
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    hrms_database::invalidate_module_entitlements(tenant_id).await;
    platform_audit(
        &db,
        user.user_id(),
        "platform.module.assigned",
        tenant_id,
        serde_json::json!({ "code": code, "enabled": body.enabled }),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Serialize, FromRow)]
pub(super) struct SubscriptionRow {
    tenant_id: Uuid,
    organisation: String,
    plan: String,
    status: String,
    limits: serde_json::Value,
    trial_ends_at: Option<DateTime<Utc>>,
    period_ends_at: Option<DateTime<Utc>>,
    cancel_at_period_end: bool,
    updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct SubscriptionBody {
    plan: String,
    status: String,
    #[serde(default)]
    limits: Option<serde_json::Value>,
    #[serde(default)]
    trial_ends_at: Option<DateTime<Utc>>,
    #[serde(default)]
    period_ends_at: Option<DateTime<Utc>>,
    #[serde(default)]
    cancel_at_period_end: Option<bool>,
}

pub(super) async fn list_subscriptions(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<SubscriptionRow>>>> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, SubscriptionRow>(
        r#"SELECT s.tenant_id, t.name AS organisation, s.plan, s.status, s.limits, s.trial_ends_at, s.period_ends_at, s.cancel_at_period_end, s.updated_at
           FROM shared.tenant_subscription_plans s
           JOIN org.tenants t ON t.id = s.tenant_id
           ORDER BY t.name"#,
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn upsert_subscription(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<SubscriptionBody>,
) -> ApiResult<Json<ApiResponse<SubscriptionRow>>> {
    require_platform(&user, &db).await?;
    let plan = non_empty(&body.plan, "plan")?.to_owned();
    let status = body.status.to_lowercase();
    if ![
        "active",
        "trial",
        "suspended",
        "expired",
        "cancelled",
        "past_due",
    ]
    .contains(&status.as_str())
    {
        return Err(ApiError::Validation(
            "status must be active, trial, suspended, expired, cancelled or past_due".into(),
        ));
    }
    // Lifecycle transitions are guarded server-side; the scheduler owns
    // trial-expiry and period-end moves, operators use the rest.
    let current: Option<String> = sqlx::query_scalar(
        "SELECT status FROM shared.tenant_subscription_plans WHERE tenant_id = $1",
    )
    .bind(id)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    if let Some(current) = &current {
        let allowed: &[&str] = match current.as_str() {
            "trial" => &["active", "expired", "cancelled", "suspended"],
            "active" => &["active", "suspended", "cancelled", "past_due", "expired"],
            "past_due" => &["active", "suspended", "cancelled", "expired"],
            "suspended" => &["active", "cancelled", "expired"],
            _ => &[],
        };
        if !allowed.contains(&status.as_str()) {
            return Err(ApiError::Conflict(format!(
                "subscription cannot move from {current} to {status}"
            )));
        }
    }
    // The plan must exist in the catalogue; a typo silently yields no modules.
    let known: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM shared.subscription_plans WHERE code = $1 AND status = 'active')",
    )
    .bind(&plan)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    if !known {
        return Err(ApiError::Validation(format!("unknown plan: {plan}")));
    }
    // Omitted limits keep their current value (a null here used to wipe them).
    sqlx::query(
        r#"INSERT INTO shared.tenant_subscription_plans
               (tenant_id, plan, status, limits, trial_ends_at, period_ends_at, cancel_at_period_end)
           VALUES ($1, $2, $3, COALESCE($4, '{}'::jsonb), $5, $6, COALESCE($7, false))
           ON CONFLICT (tenant_id) DO UPDATE
           SET plan = EXCLUDED.plan, status = EXCLUDED.status,
               limits = COALESCE($4, shared.tenant_subscription_plans.limits),
               trial_ends_at = COALESCE($5, shared.tenant_subscription_plans.trial_ends_at),
               period_ends_at = COALESCE($6, shared.tenant_subscription_plans.period_ends_at),
               cancel_at_period_end = COALESCE($7, shared.tenant_subscription_plans.cancel_at_period_end),
               updated_at = now()"#,
    )
    .bind(id)
    .bind(&plan)
    .bind(&status)
    .bind(&body.limits)
    .bind(body.trial_ends_at)
    .bind(body.period_ends_at)
    .bind(body.cancel_at_period_end)
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    platform_audit(
        &db,
        user.user_id(),
        "platform.subscription.updated",
        id,
        serde_json::json!({ "plan": plan, "status": status }),
    )
    .await;
    let row = sqlx::query_as::<_, SubscriptionRow>(
        r#"SELECT s.tenant_id, t.name AS organisation, s.plan, s.status, s.limits, s.trial_ends_at, s.period_ends_at, s.cancel_at_period_end, s.updated_at
           FROM shared.tenant_subscription_plans s
           JOIN org.tenants t ON t.id = s.tenant_id
           WHERE s.tenant_id = $1"#,
    )
    .bind(id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|byte| format!("{byte:02x}")).collect()
    }

    #[test]
    fn hmac_sha256_matches_rfc4231_vectors() {
        // RFC 4231 test cases 2 and 6.
        assert_eq!(
            hex(&hmac_sha256(b"Jefe", b"what do ya want for nothing?")),
            "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
        );
        assert_eq!(
            hex(&hmac_sha256(
                &[0xaa; 131],
                b"Test Using Larger Than Block-Size Key - Hash Key First"
            )),
            "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54"
        );
    }

    #[test]
    fn webhook_signatures_must_be_hex_hmac_of_the_body() {
        let secret = b"secret";
        let body = br#"{"event_id":"e1"}"#;
        let good = hex(&hmac_sha256(secret, body));
        assert!(verify_webhook_signature(secret, body, &good));
        assert!(verify_webhook_signature(
            secret,
            body,
            &format!("sha256={good}")
        ));
        assert!(!verify_webhook_signature(secret, body, "deadbeef"));
        assert!(!verify_webhook_signature(secret, body, ""));
        assert!(!verify_webhook_signature(b"other", body, &good));
        assert!(!verify_webhook_signature(secret, b"tampered", &good));
    }

    #[test]
    fn tax_settings_are_validated() {
        assert!(validate_billing_setting(TAX_PERCENT_KEY, "18").is_ok());
        assert!(validate_billing_setting(TAX_PERCENT_KEY, "0").is_ok());
        assert!(validate_billing_setting(TAX_PERCENT_KEY, "50").is_ok());
        for bad in ["-1", "51", "abc", "12.345"] {
            assert!(
                validate_billing_setting(TAX_PERCENT_KEY, bad).is_err(),
                "{bad} must be rejected"
            );
        }
        assert!(validate_billing_setting(TAX_LABEL_KEY, "GST").is_ok());
        assert!(validate_billing_setting(TAX_LABEL_KEY, "  ").is_err());
    }
}
