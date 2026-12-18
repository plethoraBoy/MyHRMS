//! Accounting/ERP journal export for subscription billing.
//!
//! GET /api/v1/platform/accounting/export?from=YYYY-MM-DD&to=YYYY-MM-DD&format=csv
//!
//! Reads issued invoices and recorded payments for the period and renders the
//! double-entry journal from [`crate::accounting`]. The adapter is pure; this
//! module only authorises, validates the period and loads the rows.

use axum::extract::{Extension, Query};
use axum::http::header;
use axum::response::IntoResponse;
use chrono::{DateTime, NaiveDate, Utc};
use hrms_common::{ApiError, ApiResult};
use hrms_database::{Db, map_db_error};
use hrms_security::AuthUser;
use rust_decimal::Decimal;
use sqlx::FromRow;
use uuid::Uuid;

use super::require_platform_perm;
use crate::accounting::{self, InvoiceEntry, PaymentEntry};

#[derive(Debug, serde::Deserialize)]
pub(super) struct ExportQuery {
    from: Option<String>,
    to: Option<String>,
    format: Option<String>,
}

#[derive(FromRow)]
struct InvoiceLedgerRow {
    number: i64,
    organisation: String,
    plan: String,
    amount: String,
    tax_amount: String,
    tax_label: String,
    currency: String,
    created_at: DateTime<Utc>,
}

#[derive(FromRow)]
struct PaymentLedgerRow {
    id: Uuid,
    invoice_number: i64,
    organisation: String,
    provider: String,
    amount: String,
    currency: String,
    created_at: DateTime<Utc>,
}

fn parse_date(value: Option<&str>, name: &str) -> ApiResult<NaiveDate> {
    let value = value.map(str::trim).filter(|value| !value.is_empty());
    let Some(value) = value else {
        return Err(ApiError::Validation(format!(
            "{name} is required (YYYY-MM-DD)"
        )));
    };
    NaiveDate::parse_from_str(value, "%Y-%m-%d")
        .map_err(|_| ApiError::Validation(format!("{name} must be a date in YYYY-MM-DD format")))
}

fn decimal(value: &str) -> ApiResult<Decimal> {
    value.trim().parse().map_err(|_| ApiError::Internal)
}

/// Journal-style CSV of subscription invoices and payments in the period.
pub(super) async fn export_accounting_journal(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(query): Query<ExportQuery>,
) -> ApiResult<impl IntoResponse> {
    require_platform_perm(&user, &db, "platform.billing.view").await?;
    let from = parse_date(query.from.as_deref(), "from")?;
    let to = parse_date(query.to.as_deref(), "to")?;
    if from > to {
        return Err(ApiError::Validation("from must be on or before to".into()));
    }
    if let Some(format) = query
        .format
        .as_deref()
        .map(str::trim)
        .filter(|format| !format.is_empty())
        && !format.eq_ignore_ascii_case("csv")
    {
        // Only the CSV adapter exists; refusing is better than pretending.
        return Err(ApiError::Validation("only format=csv is supported".into()));
    }

    // Drafts are not issued and voids are cancelled: neither is receivable.
    let invoices: Vec<InvoiceLedgerRow> = sqlx::query_as(
        r#"SELECT i.number, t.name AS organisation, i.plan, i.amount::text AS amount,
                  i.tax_amount::text AS tax_amount, i.tax_label, i.currency, i.created_at
           FROM shared.subscription_invoices i
           JOIN org.tenants t ON t.id = i.tenant_id
           WHERE i.status NOT IN ('draft', 'void')
             AND i.created_at >= $1::date AND i.created_at < ($2::date + 1)
           ORDER BY i.created_at, i.number"#,
    )
    .bind(from)
    .bind(to)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    // Only recorded payments moved money; failed/refunded/void rows do not.
    let payments: Vec<PaymentLedgerRow> = sqlx::query_as(
        r#"SELECT p.id, i.number AS invoice_number, t.name AS organisation, p.provider,
                  p.amount::text AS amount, p.currency, p.created_at
           FROM shared.subscription_payments p
           JOIN shared.subscription_invoices i ON i.id = p.invoice_id
           JOIN org.tenants t ON t.id = p.tenant_id
           WHERE p.status = 'recorded'
             AND p.created_at >= $1::date AND p.created_at < ($2::date + 1)
           ORDER BY p.created_at, p.id"#,
    )
    .bind(from)
    .bind(to)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    let invoice_entries: Vec<InvoiceEntry> = invoices
        .into_iter()
        .map(|row| {
            Ok(InvoiceEntry {
                number: row.number,
                organisation: row.organisation,
                plan: row.plan,
                total: decimal(&row.amount)?,
                tax_amount: decimal(&row.tax_amount)?,
                tax_label: row.tax_label,
                currency: row.currency,
                created_at: row.created_at,
            })
        })
        .collect::<ApiResult<_>>()?;
    let payment_entries: Vec<PaymentEntry> = payments
        .into_iter()
        .map(|row| {
            Ok(PaymentEntry {
                id: row.id,
                invoice_number: row.invoice_number,
                organisation: row.organisation,
                provider: row.provider,
                amount: decimal(&row.amount)?,
                currency: row.currency,
                created_at: row.created_at,
            })
        })
        .collect::<ApiResult<_>>()?;

    let csv = accounting::to_csv(&accounting::journal_lines(
        &invoice_entries,
        &payment_entries,
    ));
    Ok(([(header::CONTENT_TYPE, "text/csv; charset=utf-8")], csv))
}
