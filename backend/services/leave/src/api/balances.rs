use axum::Json;
use axum::extract::{Extension, Query};
use axum::http::HeaderMap;
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, enqueue_event, map_db_error};
use hrms_security::{AuthUser, is_elevated, require};
use rust_decimal::Decimal;
use uuid::Uuid;

use super::dto::{BalanceAdjustmentRequest, BalanceQuery, LeaveBalance};
use super::{Clients, resolve_employee_by_id, resolve_employee_id};
use crate::{idempotency, policy};

pub(super) async fn list_balances(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<BalanceQuery>,
) -> ApiResult<Json<ApiResponse<Vec<LeaveBalance>>>> {
    require(&user, "leave.apply")?;
    let tenant = user.tenant_id();
    let elevated = is_elevated(&user.0.roles);
    let mine = resolve_employee_id(&clients, tenant, user.user_id()).await;
    let target = match query.employee_id {
        Some(requested) => {
            if !elevated && mine != Some(requested) {
                return Err(ApiError::Forbidden);
            }
            Some(requested)
        }
        None if elevated => None,
        None => Some(mine.ok_or(ApiError::Validation(
            "no employee record is linked to your account".into(),
        ))?),
    };
    let rows = sqlx::query_as::<_, LeaveBalance>(
        r#"SELECT id, employee_id, leave_type_id, year, balance_days
           FROM leave.leave_balances
           WHERE tenant_id = $1
             AND ($2::uuid IS NULL OR employee_id = $2)
             AND ($3::integer IS NULL OR year = $3)
           ORDER BY year DESC, employee_id LIMIT 200"#,
    )
    .bind(tenant)
    .bind(target)
    .bind(query.year)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

/// Create the balance row for (employee, type, year) at its opening amount
/// when it does not exist yet; a no-op otherwise. The opening amount is
/// computed by `policy::opening_balance` from the annual accrual, the
/// employee's joining date, and any capped carry-forward from the previous
/// year. Runs inside the caller's transaction.
/// Opening-balance inputs, grouped so `ensure_opening_balance` stays under
/// the argument-count lint.
pub(super) struct OpeningBalanceParams {
    pub tenant: Uuid,
    pub employee_id: Uuid,
    pub leave_type_id: Uuid,
    pub year: i32,
    pub accrual_per_year: Decimal,
    pub carry_forward_max: Option<Decimal>,
    pub joining_date: Option<chrono::NaiveDate>,
    /// The leave type accrues monthly: no annual opening, carry-forward only.
    pub monthly_accrual: bool,
}

pub(super) async fn ensure_opening_balance(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    params: OpeningBalanceParams,
) -> ApiResult<()> {
    let OpeningBalanceParams {
        tenant,
        employee_id,
        leave_type_id,
        year,
        accrual_per_year,
        carry_forward_max,
        joining_date,
        monthly_accrual,
    } = params;
    let previous: Option<Decimal> = sqlx::query_scalar(
        r#"SELECT balance_days FROM leave.leave_balances
           WHERE tenant_id = $1 AND employee_id = $2 AND leave_type_id = $3 AND year = $4"#,
    )
    .bind(tenant)
    .bind(employee_id)
    .bind(leave_type_id)
    .bind(year - 1)
    .fetch_optional(&mut **tx)
    .await
    .map_err(map_db_error)?;
    let opening = policy::opening_balance(
        accrual_per_year,
        joining_date,
        year,
        carry_forward_max,
        previous,
        monthly_accrual,
    );
    sqlx::query(
        r#"INSERT INTO leave.leave_balances
           (tenant_id, employee_id, leave_type_id, year, balance_days)
           VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING"#,
    )
    .bind(tenant)
    .bind(employee_id)
    .bind(leave_type_id)
    .bind(year)
    .bind(opening)
    .execute(&mut **tx)
    .await
    .map_err(map_db_error)?;
    Ok(())
}

/// HR adjustment of one balance (grant or clawback of days). Requires the
/// `leave.balance.adjust` permission and an Idempotency-Key; a deduction
/// that would drive the balance negative is rejected. The change is
/// recorded as a domain event in the same transaction.
pub(super) async fn adjust_balance(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    headers: HeaderMap,
    Json(body): Json<BalanceAdjustmentRequest>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "leave.balance.adjust")?;
    let key = idempotency::key_from_headers(&headers)?;
    let reason = non_empty(&body.reason, "reason")?;
    if body.delta_days.is_zero() {
        return Err(ApiError::Validation("delta_days must not be zero".into()));
    }
    if !(2000..=2100).contains(&body.year) {
        return Err(ApiError::Validation(
            "year must be between 2000 and 2100".into(),
        ));
    }
    if body.delta_days.abs() > Decimal::from(366) {
        return Err(ApiError::Validation(
            "delta_days magnitude must not exceed 366".into(),
        ));
    }
    let tenant = user.tenant_id();
    // Resolve the employee (and joining date for a possible opening row)
    // before opening the transaction: never hold locks across HTTP calls.
    let employee = resolve_employee_by_id(&clients, tenant, body.employee_id).await?;
    let type_row: Option<(Decimal, Option<Decimal>, Option<Decimal>)> = sqlx::query_as(
        r#"SELECT accrual_per_year, carry_forward_max_days, accrual_days_per_month FROM leave.leave_types
           WHERE id = $1 AND (tenant_id IS NULL OR tenant_id = $2)"#,
    )
    .bind(body.leave_type_id)
    .bind(tenant)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let (accrual, carry_max, monthly_accrual) = type_row.ok_or(ApiError::NotFound)?;

    let mut tx = db.begin().await.map_err(map_db_error)?;
    if let Some(cached) = idempotency::get(&mut *tx, tenant, "leave.balance.adjust", &key).await? {
        return Ok(Json(ApiResponse::new(cached)));
    }
    ensure_opening_balance(
        &mut tx,
        OpeningBalanceParams {
            tenant,
            employee_id: body.employee_id,
            leave_type_id: body.leave_type_id,
            year: body.year,
            accrual_per_year: accrual,
            carry_forward_max: carry_max,
            joining_date: employee.joining_date,
            monthly_accrual: monthly_accrual.is_some_and(|days| days > Decimal::ZERO),
        },
    )
    .await?;

    let (balance_id, balance): (Uuid, Decimal) = sqlx::query_as(
        r#"SELECT id, balance_days FROM leave.leave_balances
           WHERE tenant_id = $1 AND employee_id = $2 AND leave_type_id = $3 AND year = $4
           FOR UPDATE"#,
    )
    .bind(tenant)
    .bind(body.employee_id)
    .bind(body.leave_type_id)
    .bind(body.year)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let adjusted = balance + body.delta_days;
    if adjusted < Decimal::ZERO {
        return Err(ApiError::Validation(
            "adjustment would make the balance negative".into(),
        ));
    }
    sqlx::query(
        "UPDATE leave.leave_balances SET balance_days = $1 WHERE id = $2 AND tenant_id = $3",
    )
    .bind(adjusted)
    .bind(balance_id)
    .bind(tenant)
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    enqueue_event(
        &mut *tx,
        tenant,
        "leave_balance",
        balance_id,
        "leave.balance_adjusted",
        serde_json::json!({
            "employee_id": body.employee_id,
            "leave_type_id": body.leave_type_id,
            "year": body.year,
            "delta_days": body.delta_days,
            "reason": reason,
            "actor_id": user.user_id(),
        }),
    )
    .await
    .map_err(map_db_error)?;

    let response = serde_json::json!({
        "employee_id": body.employee_id,
        "leave_type_id": body.leave_type_id,
        "year": body.year,
        "balance_days": adjusted,
        "delta_days": body.delta_days,
    });
    idempotency::put(&mut *tx, tenant, "leave.balance.adjust", &key, &response).await?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(response)))
}
