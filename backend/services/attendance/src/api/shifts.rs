use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use chrono::{NaiveDate, NaiveTime};
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, enqueue_event, map_db_error};
use hrms_security::{AuthUser, require};
use uuid::Uuid;

use super::dto::{
    AssignmentListQuery, Shift, ShiftAssignment, ShiftAssignmentCreate, ShiftCreate, ShiftRow,
    ShiftUpdate,
};
use super::policy::load_policy;
use super::{Clients, scope};
use crate::policy::Policy;

fn parse_time(value: &str, field: &str) -> ApiResult<NaiveTime> {
    NaiveTime::parse_from_str(value, "%H:%M")
        .or_else(|_| NaiveTime::parse_from_str(value, "%H:%M:%S"))
        .map_err(|_| ApiError::Validation(format!("{field} must be HH:MM")))
}

fn validate_grace(grace: i32) -> ApiResult<()> {
    if !(0..=120).contains(&grace) {
        return Err(ApiError::Validation("grace_minutes must be 0..=120".into()));
    }
    Ok(())
}

fn validate_half_day(half_day: i32) -> ApiResult<()> {
    if !(0..=720).contains(&half_day) {
        return Err(ApiError::Validation(
            "half_day_minutes must be 0..=720".into(),
        ));
    }
    Ok(())
}

/// Shift assignment covering `date`, if any; otherwise the tenant policy.
/// Inactive shifts are ignored so a deactivated shift falls back to policy.
pub(super) async fn effective_policy(
    db: &Db,
    tenant: Uuid,
    employee_id: Uuid,
    date: NaiveDate,
) -> ApiResult<(Policy, Option<Uuid>)> {
    let row: Option<(Uuid, NaiveTime, NaiveTime, i32, i32)> = sqlx::query_as(
        r#"SELECT s.id, s.start_time, s.end_time, s.grace_minutes, s.half_day_minutes
           FROM att.employee_shift_assignments a
           JOIN att.shifts s ON s.id = a.shift_id AND s.tenant_id = a.tenant_id
           WHERE a.tenant_id = $1 AND a.employee_id = $2
             AND a.effective_from <= $3
             AND (a.effective_to IS NULL OR a.effective_to >= $3)
             AND s.is_active
           ORDER BY a.effective_from DESC
           LIMIT 1"#,
    )
    .bind(tenant)
    .bind(employee_id)
    .bind(date)
    .fetch_optional(db)
    .await
    .map_err(map_db_error)?;
    Ok(match row {
        Some((id, start_time, end_time, grace_minutes, half_day_minutes)) => (
            Policy {
                shift_start: start_time,
                shift_end: end_time,
                grace_minutes,
                half_day_minutes,
            },
            Some(id),
        ),
        None => (load_policy(db, tenant).await?, None),
    })
}

pub(super) async fn list_shifts(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<Shift>>>> {
    require(&user, "attendance.view")?;
    let rows = sqlx::query_as::<_, ShiftRow>(
        r#"SELECT id, name, code, start_time, end_time, grace_minutes, half_day_minutes,
                  is_active, created_at, updated_at
           FROM att.shifts WHERE tenant_id = $1 ORDER BY name, code"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(
        rows.into_iter().map(Shift::from).collect(),
    )))
}

pub(super) async fn create_shift(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<ShiftCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<Shift>>)> {
    require(&user, "attendance.manage")?;
    let name = non_empty(&body.name, "name")?;
    let code = non_empty(&body.code, "code")?;
    let start_time = parse_time(&body.start_time, "start_time")?;
    let end_time = parse_time(&body.end_time, "end_time")?;
    let grace_minutes = body.grace_minutes.unwrap_or(10);
    let half_day_minutes = body.half_day_minutes.unwrap_or(240);
    validate_grace(grace_minutes)?;
    validate_half_day(half_day_minutes)?;
    let row = sqlx::query_as::<_, ShiftRow>(
        r#"INSERT INTO att.shifts
           (tenant_id, name, code, start_time, end_time, grace_minutes, half_day_minutes)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id, name, code, start_time, end_time, grace_minutes, half_day_minutes,
                     is_active, created_at, updated_at"#,
    )
    .bind(user.tenant_id())
    .bind(name)
    .bind(code)
    .bind(start_time)
    .bind(end_time)
    .bind(grace_minutes)
    .bind(half_day_minutes)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row.into()))))
}

pub(super) async fn update_shift(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<ShiftUpdate>,
) -> ApiResult<Json<ApiResponse<Shift>>> {
    require(&user, "attendance.manage")?;
    let name = body
        .name
        .as_deref()
        .map(|value| non_empty(value, "name"))
        .transpose()?;
    let code = body
        .code
        .as_deref()
        .map(|value| non_empty(value, "code"))
        .transpose()?;
    let start_time = body
        .start_time
        .as_deref()
        .map(|value| parse_time(value, "start_time"))
        .transpose()?;
    let end_time = body
        .end_time
        .as_deref()
        .map(|value| parse_time(value, "end_time"))
        .transpose()?;
    if let Some(grace) = body.grace_minutes {
        validate_grace(grace)?;
    }
    if let Some(half_day) = body.half_day_minutes {
        validate_half_day(half_day)?;
    }
    let row = sqlx::query_as::<_, ShiftRow>(
        r#"UPDATE att.shifts
           SET name = COALESCE($3, name),
               code = COALESCE($4, code),
               start_time = COALESCE($5, start_time),
               end_time = COALESCE($6, end_time),
               grace_minutes = COALESCE($7, grace_minutes),
               half_day_minutes = COALESCE($8, half_day_minutes),
               is_active = COALESCE($9, is_active),
               updated_at = now()
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, name, code, start_time, end_time, grace_minutes, half_day_minutes,
                     is_active, created_at, updated_at"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(name)
    .bind(code)
    .bind(start_time)
    .bind(end_time)
    .bind(body.grace_minutes)
    .bind(body.half_day_minutes)
    .bind(body.is_active)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(row.into())))
}

/// Soft delete: the shift stays for history but is no longer assignable or
/// used for check-in; assigned employees fall back to the tenant policy.
pub(super) async fn deactivate_shift(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Shift>>> {
    require(&user, "attendance.manage")?;
    let row = sqlx::query_as::<_, ShiftRow>(
        r#"UPDATE att.shifts SET is_active = false, updated_at = now()
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, name, code, start_time, end_time, grace_minutes, half_day_minutes,
                     is_active, created_at, updated_at"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(row.into())))
}

pub(super) async fn list_assignments(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<AssignmentListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<ShiftAssignment>>>> {
    require(&user, "attendance.view")?;
    let (_, per_page) = query.page.validated()?;
    let (all, ids) = scope(&clients, &user).await?;
    if let Some(requested) = query.employee_id
        && !all
        && !ids.contains(&requested)
    {
        return Err(ApiError::Forbidden);
    }
    let rows = sqlx::query_as::<_, ShiftAssignment>(
        r#"SELECT id, employee_id, shift_id, effective_from, effective_to, created_by, created_at
           FROM att.employee_shift_assignments
           WHERE tenant_id = $1
             AND ($2::boolean = true OR employee_id = ANY($3))
             AND ($4::uuid IS NULL OR employee_id = $4)
           ORDER BY effective_from DESC, created_at DESC
           LIMIT $5 OFFSET $6"#,
    )
    .bind(user.tenant_id())
    .bind(all)
    .bind(&ids)
    .bind(query.employee_id)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

/// Assign a shift effective-dated. The previous open assignment (if any) is
/// closed the day before the new one starts, in the same transaction.
pub(super) async fn assign_shift(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Json(body): Json<ShiftAssignmentCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<ShiftAssignment>>)> {
    require(&user, "attendance.manage")?;
    if let Some(to) = body.effective_to
        && to < body.effective_from
    {
        return Err(ApiError::Validation(
            "effective_to must be on or after effective_from".into(),
        ));
    }
    let tenant = user.tenant_id();
    // Resolve the employee before opening the transaction: never hold locks
    // across HTTP calls, and reject missing/cross-tenant employees early.
    super::resolve_employee_by_id(&clients, tenant, body.employee_id).await?;
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let shift: Option<(Uuid,)> =
        sqlx::query_as("SELECT id FROM att.shifts WHERE id = $1 AND tenant_id = $2 AND is_active")
            .bind(body.shift_id)
            .bind(tenant)
            .fetch_optional(&mut *tx)
            .await
            .map_err(map_db_error)?;
    if shift.is_none() {
        return Err(ApiError::NotFound);
    }
    let open: Option<(Uuid, NaiveDate)> = sqlx::query_as(
        r#"SELECT id, effective_from FROM att.employee_shift_assignments
           WHERE tenant_id = $1 AND employee_id = $2 AND effective_to IS NULL
           FOR UPDATE"#,
    )
    .bind(tenant)
    .bind(body.employee_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    if let Some((open_id, open_from)) = open {
        if body.effective_from <= open_from {
            return Err(ApiError::Conflict(
                "effective_from must be after the current open assignment".into(),
            ));
        }
        sqlx::query(
            "UPDATE att.employee_shift_assignments SET effective_to = $2::date - 1 WHERE id = $1",
        )
        .bind(open_id)
        .bind(body.effective_from)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    }
    let row = sqlx::query_as::<_, ShiftAssignment>(
        r#"INSERT INTO att.employee_shift_assignments
           (tenant_id, employee_id, shift_id, effective_from, effective_to, created_by)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id, employee_id, shift_id, effective_from, effective_to, created_by, created_at"#,
    )
    .bind(tenant)
    .bind(body.employee_id)
    .bind(body.shift_id)
    .bind(body.effective_from)
    .bind(body.effective_to)
    .bind(user.user_id())
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    enqueue_event(
        &mut *tx,
        tenant,
        "attendance_shift_assignment",
        row.id,
        "attendance.shift_assigned",
        serde_json::json!({
            "employee_id": row.employee_id,
            "shift_id": row.shift_id,
            "effective_from": row.effective_from,
        }),
    )
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}
