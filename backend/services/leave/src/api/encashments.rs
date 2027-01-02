use axum::Json;
use axum::extract::{Extension, Query};
use axum::http::HeaderMap;
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::{Db, enqueue_event, map_db_error};
use hrms_security::{AuthUser, is_elevated, require};
use rust_decimal::Decimal;
use uuid::Uuid;

use super::Clients;
use super::dto::{EncashmentQuery, EncashmentRequest, LeaveEncashment};
use super::{resolve_employee_by_id, resolve_employee_id};
use crate::idempotency;

/// Idempotency scope of a payout, shared by the cached response and the
/// unique key on the encashment row.
const SCOPE: &str = "leave.encashment";

/// HR encashment of N days of one balance: the days are debited from the
/// balance, the payout is recorded, and the change is published as a domain
/// event, all in one transaction. Requires `leave.balance.adjust` and an
/// Idempotency-Key; a retry with the same key replays the first response.
pub(super) async fn create_encashment(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    headers: HeaderMap,
    Json(body): Json<EncashmentRequest>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "leave.balance.adjust")?;
    let key = idempotency::key_from_headers(&headers)?;
    if !(2000..=2100).contains(&body.year) {
        return Err(ApiError::Validation(
            "year must be between 2000 and 2100".into(),
        ));
    }
    if body.days <= Decimal::ZERO {
        return Err(ApiError::Validation(
            "days must be greater than zero".into(),
        ));
    }
    // numeric(6,2) is the column type: reject what the database cannot store.
    if body.days.round_dp(2) != body.days || body.days > Decimal::new(999_999, 2) {
        return Err(ApiError::Validation(
            "days must fit numeric(6,2) with at most two decimals".into(),
        ));
    }
    if body
        .amount_per_day
        .is_some_and(|per_day| per_day < Decimal::ZERO || per_day.round_dp(2) != per_day)
    {
        return Err(ApiError::Validation(
            "amount_per_day must be non-negative with at most two decimals".into(),
        ));
    }
    let amount = body
        .amount_per_day
        .map(|per_day| (per_day * body.days).round_dp(2));
    // numeric(14,2) holds 12 integer digits.
    if amount.is_some_and(|amount| amount > Decimal::new(99_999_999_999_999, 2)) {
        return Err(ApiError::Validation("amount is out of range".into()));
    }
    let tenant = user.tenant_id();
    // Resolve the employee before opening the transaction: never hold locks
    // across HTTP calls, and reject missing/cross-tenant employees early.
    resolve_employee_by_id(&clients, tenant, body.employee_id).await?;

    let mut tx = db.begin().await.map_err(map_db_error)?;
    if let Some(cached) = idempotency::get(&mut *tx, tenant, SCOPE, &key).await? {
        return Ok(Json(ApiResponse::new(cached)));
    }
    // Lock the balance row first: concurrent payouts of the same balance
    // serialise here, so every check below sees the committed state.
    let locked: Option<(Uuid, Decimal)> = sqlx::query_as(
        r#"SELECT id, balance_days FROM leave.leave_balances
           WHERE tenant_id = $1 AND employee_id = $2 AND leave_type_id = $3 AND year = $4
           FOR UPDATE"#,
    )
    .bind(tenant)
    .bind(body.employee_id)
    .bind(body.leave_type_id)
    .bind(body.year)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let (balance_id, balance) = locked.ok_or_else(|| {
        ApiError::Validation(
            "no leave balance exists for this employee, leave type and year".into(),
        )
    })?;
    // A retry may have committed while we waited on the row lock; replay it
    // before the balance check, which the first request already passed.
    if let Some(cached) = idempotency::get(&mut *tx, tenant, SCOPE, &key).await? {
        return Ok(Json(ApiResponse::new(cached)));
    }
    if balance < body.days {
        return Err(ApiError::Conflict("insufficient leave balance".into()));
    }

    let encashment = sqlx::query_as::<_, LeaveEncashment>(
        r#"INSERT INTO leave.encashments
               (tenant_id, employee_id, leave_type_id, year, days, amount_per_day, amount,
                payroll_reference, notes, encashed_by, idempotency_key)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
           RETURNING id, employee_id, leave_type_id, year, days, amount_per_day, amount,
                     payroll_reference, notes, encashed_by, created_at"#,
    )
    .bind(tenant)
    .bind(body.employee_id)
    .bind(body.leave_type_id)
    .bind(body.year)
    .bind(body.days)
    .bind(body.amount_per_day)
    .bind(amount)
    .bind(body.payroll_reference.as_deref())
    .bind(body.notes.as_deref())
    .bind(user.user_id())
    .bind(&key)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| match &e {
        // Backstop for the replay checks above: never record a payout twice.
        sqlx::Error::Database(db_err)
            if db_err.constraint() == Some("encashments_tenant_id_idempotency_key_key") =>
        {
            ApiError::Conflict("encashment already recorded for this idempotency key".into())
        }
        _ => map_db_error(e),
    })?;

    let remaining = balance - body.days;
    sqlx::query(
        "UPDATE leave.leave_balances SET balance_days = $1 WHERE id = $2 AND tenant_id = $3",
    )
    .bind(remaining)
    .bind(balance_id)
    .bind(tenant)
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    enqueue_event(
        &mut *tx,
        tenant,
        "leave_encashment",
        encashment.id,
        "leave.balance_encashed",
        serde_json::json!({
            "encashment_id": encashment.id,
            "employee_id": body.employee_id,
            "leave_type_id": body.leave_type_id,
            "year": body.year,
            "days": body.days,
            "amount": amount,
            "payroll_reference": body.payroll_reference,
            "actor_id": user.user_id(),
            "balance_days": remaining,
        }),
    )
    .await
    .map_err(map_db_error)?;

    let response = serde_json::json!({
        "id": encashment.id,
        "employee_id": encashment.employee_id,
        "leave_type_id": encashment.leave_type_id,
        "year": encashment.year,
        "days": encashment.days,
        "amount_per_day": encashment.amount_per_day,
        "amount": encashment.amount,
        "payroll_reference": encashment.payroll_reference,
        "notes": encashment.notes,
        "encashed_by": encashment.encashed_by,
        "created_at": encashment.created_at,
        "balance_days": remaining,
    });
    idempotency::put(&mut *tx, tenant, SCOPE, &key, &response).await?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(response)))
}

/// Encashments under the same scope as the balance list: elevated roles see
/// any tenant row, others only their own employee id.
pub(super) async fn list_encashments(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<EncashmentQuery>,
) -> ApiResult<Json<ApiResponse<Vec<LeaveEncashment>>>> {
    require(&user, "leave.view")?;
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
    let rows = sqlx::query_as::<_, LeaveEncashment>(
        r#"SELECT id, employee_id, leave_type_id, year, days, amount_per_day, amount,
                  payroll_reference, notes, encashed_by, created_at
           FROM leave.encashments
           WHERE tenant_id = $1
             AND ($2::uuid IS NULL OR employee_id = $2)
             AND ($3::integer IS NULL OR year = $3)
           ORDER BY created_at DESC, id LIMIT 200"#,
    )
    .bind(tenant)
    .bind(target)
    .bind(query.year)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}
