use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use chrono::{Datelike, NaiveDate, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::{Db, enqueue_event, map_db_error};
use hrms_security::{AuthUser, require};

use super::dto::{AttendanceRecord, CheckInResponse, ListQuery, SummaryQuery};
use super::policy::load_policy;
use super::{Clients, resolve_employee, scope, shifts};
use crate::policy;

pub(super) async fn today(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
) -> ApiResult<Json<ApiResponse<Option<AttendanceRecord>>>> {
    require(&user, "attendance.view")?;
    let employee = resolve_employee(&clients, user.tenant_id(), user.user_id()).await?;
    let record = sqlx::query_as::<_, AttendanceRecord>(
        r#"SELECT id, employee_id, work_date, check_in_at, check_out_at, status, source,
                  worked_minutes, notes, created_at, updated_at
           FROM att.attendance_records
           WHERE tenant_id = $1 AND employee_id = $2 AND work_date = $3"#,
    )
    .bind(user.tenant_id())
    .bind(employee.id)
    .bind(Utc::now().date_naive())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(record)))
}

pub(super) async fn check_in(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
) -> ApiResult<(StatusCode, Json<ApiResponse<CheckInResponse>>)> {
    require(&user, "attendance.view")?;
    let tenant = user.tenant_id();
    let employee = resolve_employee(&clients, tenant, user.user_id()).await?;
    if employee.status != "active" && employee.status != "probation" {
        return Err(ApiError::Forbidden);
    }
    let record = sqlx::query_as::<_, AttendanceRecord>(
        r#"INSERT INTO att.attendance_records (tenant_id, employee_id, work_date, check_in_at)
           VALUES ($1, $2, $3, now())
           ON CONFLICT (tenant_id, employee_id, work_date) DO NOTHING
           RETURNING id, employee_id, work_date, check_in_at, check_out_at, status, source,
                     worked_minutes, notes, created_at, updated_at"#,
    )
    .bind(tenant)
    .bind(employee.id)
    .bind(Utc::now().date_naive())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    match record {
        Some(record) => {
            // Assigned shift for today wins; the tenant policy is the fallback.
            let (effective, shift_id) =
                shifts::effective_policy(&db, tenant, employee.id, record.work_date).await?;
            let late_minutes = record
                .check_in_at
                .map(|at| policy::late_minutes(&effective, at.time()))
                .unwrap_or(0);
            Ok((
                StatusCode::CREATED,
                Json(ApiResponse::new(CheckInResponse {
                    record,
                    late_minutes,
                    shift_id,
                })),
            ))
        }
        None => Err(ApiError::Conflict(
            "you have already checked in today".into(),
        )),
    }
}

pub(super) async fn check_out(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
) -> ApiResult<Json<ApiResponse<AttendanceRecord>>> {
    require(&user, "attendance.view")?;
    let tenant = user.tenant_id();
    let employee = resolve_employee(&clients, tenant, user.user_id()).await?;

    let mut tx = db.begin().await.map_err(map_db_error)?;
    let open = sqlx::query_as::<_, AttendanceRecord>(
        r#"SELECT id, employee_id, work_date, check_in_at, check_out_at, status, source,
                  worked_minutes, notes, created_at, updated_at
           FROM att.attendance_records
           WHERE tenant_id = $1 AND employee_id = $2 AND check_in_at IS NOT NULL
             AND check_out_at IS NULL
           ORDER BY check_in_at DESC
           FOR UPDATE"#,
    )
    .bind(tenant)
    .bind(employee.id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?
    .ok_or_else(|| ApiError::Conflict("no open check-in for today".into()))?;

    // The shift assigned on the record's work date drives the day status;
    // without one this is exactly the tenant policy.
    let (policy, _) = shifts::effective_policy(&db, tenant, employee.id, open.work_date).await?;
    let now = Utc::now();
    let minutes = policy::worked_minutes(open.check_in_at.unwrap_or(now), now);
    let status = policy::day_status(&policy, minutes);
    let record = sqlx::query_as::<_, AttendanceRecord>(
        r#"UPDATE att.attendance_records
           SET check_out_at = $2, worked_minutes = $3, status = $4, updated_at = now()
           WHERE id = $1 AND tenant_id = $5
           RETURNING id, employee_id, work_date, check_in_at, check_out_at, status, source,
                     worked_minutes, notes, created_at, updated_at"#,
    )
    .bind(open.id)
    .bind(now)
    .bind(minutes as i32)
    .bind(status)
    .bind(tenant)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    enqueue_event(
        &mut *tx,
        tenant,
        "attendance",
        record.id,
        "attendance.checked_out",
        serde_json::json!({ "employee_id": record.employee_id, "worked_minutes": minutes }),
    )
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(record)))
}

pub(super) async fn list_records(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<ListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<AttendanceRecord>>>> {
    require(&user, "attendance.view")?;
    let (_, per_page) = query.page.validated()?;
    let (all, ids) = scope(&clients, &user).await?;
    if let Some(requested) = query.employee_id
        && !all
        && !ids.contains(&requested)
    {
        return Err(ApiError::Forbidden);
    }
    let rows = sqlx::query_as::<_, AttendanceRecord>(
        r#"SELECT id, employee_id, work_date, check_in_at, check_out_at, status, source,
                  worked_minutes, notes, created_at, updated_at
           FROM att.attendance_records
           WHERE tenant_id = $1
             AND ($2::boolean = true OR employee_id = ANY($3))
             AND ($4::uuid IS NULL OR employee_id = $4)
             AND ($5::date IS NULL OR work_date >= $5)
             AND ($6::date IS NULL OR work_date <= $6)
           ORDER BY work_date DESC, created_at DESC
           LIMIT $7 OFFSET $8"#,
    )
    .bind(user.tenant_id())
    .bind(all)
    .bind(&ids)
    .bind(query.employee_id)
    .bind(query.from)
    .bind(query.to)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn get_record(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<uuid::Uuid>,
) -> ApiResult<Json<ApiResponse<AttendanceRecord>>> {
    require(&user, "attendance.view")?;
    let (all, ids) = scope(&clients, &user).await?;
    let row = sqlx::query_as::<_, AttendanceRecord>(
        r#"SELECT id, employee_id, work_date, check_in_at, check_out_at, status, source,
                  worked_minutes, notes, created_at, updated_at
           FROM att.attendance_records
           WHERE tenant_id = $1 AND id = $2
             AND ($3::boolean = true OR employee_id = ANY($4))"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(all)
    .bind(&ids)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(row)))
}

pub(super) async fn summary(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<SummaryQuery>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "attendance.view")?;
    let (all, ids) = scope(&clients, &user).await?;
    if let Some(requested) = query.employee_id
        && !all
        && !ids.contains(&requested)
    {
        return Err(ApiError::Forbidden);
    }
    let month = query
        .month
        .unwrap_or_else(|| Utc::now().format("%Y-%m").to_string());
    let start = NaiveDate::parse_from_str(&format!("{month}-01"), "%Y-%m-%d")
        .map_err(|_| ApiError::Validation("month must be YYYY-MM".into()))?;
    let end = if start.month() == 12 {
        NaiveDate::from_ymd_opt(start.year() + 1, 1, 1)
    } else {
        NaiveDate::from_ymd_opt(start.year(), start.month() + 1, 1)
    }
    .ok_or(ApiError::Internal)?
    .pred_opt()
    .ok_or(ApiError::Internal)?;

    // Totals over the whole month computed in SQL: the previous version
    // fetched every raw row into Rust just to sum it. Overtime is the sum of
    // each day's excess over the scheduled shift length.
    let attendance_policy = load_policy(&db, user.tenant_id()).await?;
    let shift = policy::shift_minutes(&attendance_policy);
    let totals: (i64, i64, i64, i64, i64) = sqlx::query_as(
        r#"SELECT COALESCE(sum(worked_minutes), 0)::bigint,
                  count(*) FILTER (WHERE status = 'present'),
                  count(*) FILTER (WHERE status = 'half_day'),
                  count(*) FILTER (WHERE status = 'absent'),
                  COALESCE(sum(GREATEST(worked_minutes - $7, 0)), 0)::bigint
           FROM att.attendance_records
           WHERE tenant_id = $1
             AND ($2::boolean = true OR employee_id = ANY($3))
             AND ($4::uuid IS NULL OR employee_id = $4)
             AND work_date BETWEEN $5 AND $6"#,
    )
    .bind(user.tenant_id())
    .bind(all)
    .bind(&ids)
    .bind(query.employee_id)
    .bind(start)
    .bind(end)
    .bind(shift)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    // Bounded copy of the rows for callers that display them; the totals
    // above still cover the full month.
    let rows = sqlx::query_as::<_, AttendanceRecord>(
        r#"SELECT id, employee_id, work_date, check_in_at, check_out_at, status, source,
                  worked_minutes, notes, created_at, updated_at
           FROM att.attendance_records
           WHERE tenant_id = $1
             AND ($2::boolean = true OR employee_id = ANY($3))
             AND ($4::uuid IS NULL OR employee_id = $4)
             AND work_date BETWEEN $5 AND $6
           ORDER BY work_date
           LIMIT 1000"#,
    )
    .bind(user.tenant_id())
    .bind(all)
    .bind(&ids)
    .bind(query.employee_id)
    .bind(start)
    .bind(end)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    let (total_minutes, present_days, half_days, absent_days, overtime) = totals;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "month": month,
        "records": rows,
        "totals": {
            "worked_minutes": total_minutes,
            "overtime_minutes": overtime,
            "present_days": present_days,
            "half_days": half_days,
            "absent_days": absent_days,
        }
    }))))
}
