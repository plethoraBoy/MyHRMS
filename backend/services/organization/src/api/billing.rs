use axum::Json;
use axum::extract::{Extension, Path};
use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::AuthUser;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use super::*;

#[derive(Serialize, FromRow)]
pub(super) struct InvoiceRow {
    id: Uuid,
    tenant_id: Uuid,
    organisation: String,
    plan: String,
    amount: String,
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
        r#"SELECT i.id, i.tenant_id, t.name AS organisation, i.plan, i.amount::text,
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
    let amount: rust_decimal::Decimal = body
        .amount
        .trim()
        .parse()
        .map_err(|_| ApiError::Validation("amount must be a number".into()))?;
    // The column is numeric(12,2): reject anything that would silently round
    // or overflow instead of storing a different amount than was entered.
    if amount < rust_decimal::Decimal::ZERO
        || amount.round_dp(2) != amount
        || amount
            > rust_decimal::Decimal::from(9_999_999_999i64)
                + rust_decimal::Decimal::from(99) / rust_decimal::Decimal::from(100)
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
    let id: Uuid = sqlx::query_scalar(
        r#"INSERT INTO shared.subscription_invoices
           (tenant_id, plan, amount, currency, status, provider, reference)
           VALUES ($1, $2, $3, $4, $5, 'manual', $6) RETURNING id"#,
    )
    .bind(body.tenant_id)
    .bind(&plan)
    .bind(amount)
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
        serde_json::json!({ "invoice": id, "plan": plan, "status": status }),
    )
    .await;
    let row = sqlx::query_as::<_, InvoiceRow>(
        r#"SELECT i.id, i.tenant_id, t.name AS organisation, i.plan, i.amount::text,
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
        r#"SELECT i.id, i.tenant_id, t.name AS organisation, i.plan, i.amount::text,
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
