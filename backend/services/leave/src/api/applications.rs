use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::{HeaderMap, StatusCode};
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, enqueue_event, map_db_error};
use hrms_security::{AuthUser, is_elevated, require};
use rust_decimal::Decimal;
use uuid::Uuid;

use super::balances::{OpeningBalanceParams, ensure_opening_balance};
use super::dto::{ApplicationQuery, ApplyRequest, DecisionRequest, LeaveApplication};
use super::{Clients, resolve_employee, resolve_employee_id, resolve_manager, resolve_reports};
use crate::{idempotency, policy};

pub(super) async fn apply(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    headers: HeaderMap,
    Json(body): Json<ApplyRequest>,
) -> ApiResult<(StatusCode, Json<ApiResponse<serde_json::Value>>)> {
    require(&user, "leave.apply")?;
    let key = idempotency::key_from_headers(&headers)?;
    let reason = non_empty(&body.reason, "reason")?;
    let tenant = user.tenant_id();
    let employee = resolve_employee(&clients, tenant, user.user_id()).await?;
    if employee.status != "active" && employee.status != "probation" {
        return Err(ApiError::Forbidden);
    }
    let year = policy::balance_year(body.start_date);
    // Resolve cross-service data before opening the transaction: never hold
    // database locks while waiting on another service.
    let approver_user_id = resolve_manager(&clients, tenant, employee.id).await;
    let holiday_rows: Vec<chrono::NaiveDate> = sqlx::query_scalar(
        r#"SELECT holiday_date FROM leave.holidays
           WHERE tenant_id = $1 AND holiday_date BETWEEN $2 AND $3"#,
    )
    .bind(tenant)
    .bind(body.start_date)
    .bind(body.end_date)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let holidays: std::collections::HashSet<chrono::NaiveDate> = holiday_rows.into_iter().collect();
    let working_days = policy::working_days_on(body.start_date, body.end_date, &holidays)?;
    // A half day covers half of one working day only.
    let half_day = body.half_day.unwrap_or(false);
    let days = if half_day {
        if body.start_date != body.end_date {
            return Err(ApiError::Validation(
                "half-day leave must be a single day".into(),
            ));
        }
        Decimal::new(5, 1)
    } else {
        working_days
    };

    let type_row: Option<(Decimal, Option<Decimal>, Option<Decimal>)> = sqlx::query_as(
        r#"SELECT accrual_per_year, carry_forward_max_days, accrual_days_per_month FROM leave.leave_types
           WHERE id = $1 AND (tenant_id IS NULL OR tenant_id = $2)"#,
    )
    .bind(body.leave_type_id)
    .bind(tenant)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let (accrual, carry_forward_max, monthly_accrual) = type_row.ok_or(ApiError::NotFound)?;

    let mut tx = db.begin().await.map_err(map_db_error)?;
    if let Some(cached) = idempotency::get(&mut *tx, tenant, "leave.apply", &key).await? {
        return Ok((StatusCode::CREATED, Json(ApiResponse::new(cached))));
    }

    // First application of the year opens the balance at its opening amount
    // (pro-rated for mid-year joiners, plus any capped carry-forward; see
    // policy::opening_balance and docs/SCOPE.md).
    ensure_opening_balance(
        &mut tx,
        OpeningBalanceParams {
            tenant,
            employee_id: employee.id,
            leave_type_id: body.leave_type_id,
            year,
            accrual_per_year: accrual,
            carry_forward_max,
            joining_date: employee.joining_date,
            monthly_accrual: monthly_accrual.is_some_and(|days| days > Decimal::ZERO),
        },
    )
    .await?;

    let conflicts: bool = sqlx::query_scalar(
        r#"SELECT EXISTS (
             SELECT 1 FROM leave.leave_requests
             WHERE tenant_id = $1 AND employee_id = $2
               AND status IN ('pending','approved')
               AND start_date <= $4 AND end_date >= $3
           )"#,
    )
    .bind(tenant)
    .bind(employee.id)
    .bind(body.start_date)
    .bind(body.end_date)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    if conflicts {
        return Err(ApiError::Conflict(
            "leave range overlaps an existing request".into(),
        ));
    }

    let balance: Decimal = sqlx::query_scalar(
        r#"SELECT balance_days FROM leave.leave_balances
           WHERE tenant_id = $1 AND employee_id = $2 AND leave_type_id = $3 AND year = $4
           FOR UPDATE"#,
    )
    .bind(tenant)
    .bind(employee.id)
    .bind(body.leave_type_id)
    .bind(year)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let pending: Decimal = sqlx::query_scalar(
        r#"SELECT COALESCE(sum(days), 0) FROM leave.leave_requests
           WHERE tenant_id = $1 AND employee_id = $2 AND leave_type_id = $3
             AND EXTRACT(YEAR FROM start_date) = $4 AND status = 'pending'"#,
    )
    .bind(tenant)
    .bind(employee.id)
    .bind(body.leave_type_id)
    .bind(year)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    if balance - pending < days {
        return Err(ApiError::Conflict("insufficient leave balance".into()));
    }

    let request = sqlx::query_as::<_, LeaveApplication>(
        r#"INSERT INTO leave.leave_requests
           (tenant_id, employee_id, leave_type_id, start_date, end_date, days, half_day, reason, requested_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           RETURNING id, tenant_id, employee_id, leave_type_id, start_date, end_date, days,
                     half_day, reason, status, requested_by, decided_by, decided_at, created_at"#,
    )
    .bind(tenant)
    .bind(employee.id)
    .bind(body.leave_type_id)
    .bind(body.start_date)
    .bind(body.end_date)
    .bind(days)
    .bind(half_day)
    .bind(reason)
    .bind(user.user_id())
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| match &e {
        // Backstop for the check above: two concurrent requests cannot both land.
        sqlx::Error::Database(db_err)
            if db_err.constraint() == Some("leave_requests_no_overlap") =>
        {
            ApiError::Conflict("leave range overlaps an existing request".into())
        }
        _ => map_db_error(e),
    })?;

    sqlx::query(
        r#"INSERT INTO leave.approval_actions
           (tenant_id, request_id, actor_id, action, previous_status, new_status)
           VALUES ($1,$2,$3,'submit','none','pending')"#,
    )
    .bind(tenant)
    .bind(request.id)
    .bind(user.user_id())
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    enqueue_event(
        &mut *tx,
        tenant,
        "leave_request",
        request.id,
        "leave.requested",
        serde_json::json!({
            "request_id": request.id,
            "employee_id": employee.id,
            "days": days,
            // Recipient is resolved by the owning service, not guessed by consumers.
            "approver_user_id": approver_user_id,
        }),
    )
    .await
    .map_err(map_db_error)?;

    let response = serde_json::json!({
        "id": request.id,
        "status": request.status,
        "days": request.days,
        "half_day": request.half_day,
        "start_date": request.start_date,
        "end_date": request.end_date,
    });
    idempotency::put(&mut *tx, tenant, "leave.apply", &key, &response).await?;
    tx.commit().await.map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(response))))
}

pub(super) async fn decide(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    Json(body): Json<DecisionRequest>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "leave.approve")?;
    let key = idempotency::key_from_headers(&headers)?;
    let tenant = user.tenant_id();
    let decision = body.decision.to_lowercase();
    if decision != "approve" && decision != "reject" {
        return Err(ApiError::Validation(
            "decision must be approve or reject".into(),
        ));
    }
    let elevated = is_elevated(&user.0.roles);
    let mut tx = db.begin().await.map_err(map_db_error)?;
    if let Some(cached) = idempotency::get(&mut *tx, tenant, "leave.decision", &key).await? {
        return Ok(Json(ApiResponse::new(cached)));
    }
    let request = sqlx::query_as::<_, LeaveApplication>(
        r#"SELECT id, tenant_id, employee_id, leave_type_id, start_date, end_date, days,
                  half_day, reason, status, requested_by, decided_by, decided_at, created_at
           FROM leave.leave_requests WHERE id = $1 AND tenant_id = $2 FOR UPDATE"#,
    )
    .bind(id)
    .bind(tenant)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    // A retry may have committed while we waited on the row lock; replay it.
    if let Some(cached) = idempotency::get(&mut *tx, tenant, "leave.decision", &key).await? {
        return Ok(Json(ApiResponse::new(cached)));
    }
    if request.status != "pending" {
        return Err(ApiError::Conflict(
            "leave request is no longer pending".into(),
        ));
    }
    if request.requested_by == user.user_id() {
        return Err(ApiError::Forbidden);
    }

    let manager_user_id = resolve_manager(&clients, tenant, request.employee_id).await;
    if !policy::can_approve(user.user_id(), manager_user_id, elevated) {
        // Approval delegation: the manager may hand approval rights to a
        // delegate for a fixed window (leave.approval_delegations). Elevated
        // roles handled above remain the escalation path.
        let delegated: bool = sqlx::query_scalar(
            r#"SELECT EXISTS (SELECT 1 FROM leave.approval_delegations
               WHERE tenant_id = $1 AND delegator_user_id = $2 AND delegate_user_id = $3
                 AND CURRENT_DATE BETWEEN starts_on AND ends_on)"#,
        )
        .bind(tenant)
        .bind(manager_user_id)
        .bind(user.user_id())
        .fetch_one(&mut *tx)
        .await
        .map_err(map_db_error)?;
        if !delegated {
            return Err(ApiError::Forbidden);
        }
    }

    let new_status = if decision == "approve" {
        "approved"
    } else {
        "rejected"
    };
    if decision == "approve" {
        let year = policy::balance_year(request.start_date);
        let balance: Decimal = sqlx::query_scalar(
            r#"SELECT balance_days FROM leave.leave_balances
               WHERE tenant_id = $1 AND employee_id = $2 AND leave_type_id = $3 AND year = $4
               FOR UPDATE"#,
        )
        .bind(tenant)
        .bind(request.employee_id)
        .bind(request.leave_type_id)
        .bind(year)
        .fetch_one(&mut *tx)
        .await
        .map_err(map_db_error)?;
        if balance < request.days {
            return Err(ApiError::Conflict(
                "insufficient leave balance at approval time".into(),
            ));
        }
        sqlx::query(
            r#"UPDATE leave.leave_balances SET balance_days = balance_days - $4
               WHERE tenant_id = $1 AND employee_id = $2 AND leave_type_id = $3 AND year = $5"#,
        )
        .bind(tenant)
        .bind(request.employee_id)
        .bind(request.leave_type_id)
        .bind(request.days)
        .bind(year)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    }

    let decided = sqlx::query_as::<_, LeaveApplication>(
        r#"UPDATE leave.leave_requests
           SET status = $3, decided_by = $4, decided_at = now(), decision_note = $5
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, tenant_id, employee_id, leave_type_id, start_date, end_date, days,
                     half_day, reason, status, requested_by, decided_by, decided_at, created_at"#,
    )
    .bind(id)
    .bind(tenant)
    .bind(new_status)
    .bind(user.user_id())
    .bind(body.comment.as_deref())
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    sqlx::query(
        r#"INSERT INTO leave.approval_actions
           (tenant_id, request_id, actor_id, action, previous_status, new_status, comment)
           VALUES ($1,$2,$3,$4,'pending',$5,$6)"#,
    )
    .bind(tenant)
    .bind(id)
    .bind(user.user_id())
    .bind(&decision)
    .bind(new_status)
    .bind(body.comment.as_deref())
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    enqueue_event(
        &mut *tx,
        tenant,
        "leave_request",
        id,
        "leave.decided",
        serde_json::json!({
            "request_id": id,
            "status": new_status,
            "actor_id": user.user_id(),
            "recipient_id": request.requested_by,
        }),
    )
    .await
    .map_err(map_db_error)?;

    let response = serde_json::json!({
        "id": decided.id, "status": decided.status, "decided_by": decided.decided_by,
        "decided_at": decided.decided_at,
    });
    idempotency::put(&mut *tx, tenant, "leave.decision", &key, &response).await?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(response)))
}

/// Withdraw a pending request so its reserved balance is released.
pub(super) async fn cancel(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "leave.view")?;
    let tenant = user.tenant_id();
    let elevated = is_elevated(&user.0.roles);
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let row: Option<(String, Uuid)> = sqlx::query_as(
        "SELECT status, requested_by FROM leave.leave_requests WHERE id = $1 AND tenant_id = $2 FOR UPDATE",
    )
    .bind(id)
    .bind(tenant)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let (status, requested_by) = row.ok_or(ApiError::NotFound)?;
    if requested_by != user.user_id() && !elevated {
        return Err(ApiError::Forbidden);
    }
    if status != "pending" {
        return Err(ApiError::Conflict(
            "only pending requests can be cancelled".into(),
        ));
    }
    sqlx::query("UPDATE leave.leave_requests SET status = 'cancelled' WHERE id = $1 AND tenant_id = $2 AND status = 'pending'")
        .bind(id)
        .bind(tenant)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    sqlx::query(
        r#"INSERT INTO leave.approval_actions
           (tenant_id, request_id, actor_id, action, previous_status, new_status)
           VALUES ($1,$2,$3,'cancel','pending','cancelled')"#,
    )
    .bind(tenant)
    .bind(id)
    .bind(user.user_id())
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(
        serde_json::json!({ "id": id, "status": "cancelled" }),
    )))
}

pub(super) async fn list_applications(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<ApplicationQuery>,
) -> ApiResult<Json<ApiResponse<Vec<LeaveApplication>>>> {
    require(&user, "leave.view")?;
    let (_, per_page) = query.page.validated()?;
    let tenant = user.tenant_id();
    let elevated = is_elevated(&user.0.roles);
    let mut scope_ids: Vec<Uuid> = Vec::new();
    if !elevated {
        let mine = resolve_employee_id(&clients, tenant, user.user_id())
            .await
            .ok_or(ApiError::Forbidden)?;
        scope_ids = resolve_reports(&clients, tenant, mine).await;
        scope_ids.push(mine);
    }
    let rows = sqlx::query_as::<_, LeaveApplication>(
        r#"SELECT id, tenant_id, employee_id, leave_type_id, start_date, end_date, days,
                  half_day, reason, status, requested_by, decided_by, decided_at, created_at
           FROM leave.leave_requests
           WHERE tenant_id = $1
             AND ($2::text IS NULL OR status = $2)
             AND ($3::boolean = false OR employee_id = ANY($4))
           ORDER BY created_at DESC LIMIT $5 OFFSET $6"#,
    )
    .bind(tenant)
    .bind(query.status)
    .bind(!elevated)
    .bind(&scope_ids)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

/// Single application under the same scope as the list: elevated roles see
/// any tenant row, others only their own and their direct reports. Out of
/// scope is indistinguishable from missing (404).
pub(super) async fn get_application(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<LeaveApplication>>> {
    require(&user, "leave.view")?;
    let tenant = user.tenant_id();
    let elevated = is_elevated(&user.0.roles);
    let mut scope_ids: Vec<Uuid> = Vec::new();
    if !elevated {
        let mine = resolve_employee_id(&clients, tenant, user.user_id())
            .await
            .ok_or(ApiError::Forbidden)?;
        scope_ids = resolve_reports(&clients, tenant, mine).await;
        scope_ids.push(mine);
    }
    let row = sqlx::query_as::<_, LeaveApplication>(
        r#"SELECT id, tenant_id, employee_id, leave_type_id, start_date, end_date, days,
                  half_day, reason, status, requested_by, decided_by, decided_at, created_at
           FROM leave.leave_requests
           WHERE tenant_id = $1 AND id = $2
             AND ($3::boolean = false OR employee_id = ANY($4))"#,
    )
    .bind(tenant)
    .bind(id)
    .bind(!elevated)
    .bind(&scope_ids)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(row)))
}
