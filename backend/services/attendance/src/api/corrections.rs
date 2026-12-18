use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, enqueue_event, map_db_error};
use hrms_security::{AuthUser, is_elevated, require};
use uuid::Uuid;

use super::dto::{CorrectionCreate, CorrectionListQuery, CorrectionRequest, DecisionBody};
use super::{Clients, resolve_employee, resolve_manager, scope, shifts};
use crate::policy;

pub(super) async fn create_correction_for(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(attendance_id): Path<Uuid>,
    Json(body): Json<CorrectionCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<CorrectionRequest>>)> {
    require(&user, "attendance.correct")?;
    let reason = non_empty(&body.reason, "reason")?;
    if body.requested_in.is_none() && body.requested_out.is_none() {
        return Err(ApiError::Validation(
            "request at least one corrected time".into(),
        ));
    }
    if !policy::validate_times(body.requested_in, body.requested_out) {
        return Err(ApiError::Validation(
            "requested_out must be after requested_in".into(),
        ));
    }
    let tenant = user.tenant_id();
    let employee = resolve_employee(&clients, tenant, user.user_id()).await?;
    let record: Option<(Uuid,)> = sqlx::query_as(
        "SELECT id FROM att.attendance_records WHERE id = $1 AND tenant_id = $2 AND employee_id = $3",
    )
    .bind(attendance_id)
    .bind(tenant)
    .bind(employee.id)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    if record.is_none() {
        return Err(ApiError::NotFound);
    }
    let row = sqlx::query_as::<_, CorrectionRequest>(
        r#"INSERT INTO att.correction_requests
           (tenant_id, attendance_id, employee_id, requested_in, requested_out, reason, requested_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id, attendance_id, employee_id, requested_in, requested_out, reason, status,
                     requested_by, decided_by, decided_at, decision_note, created_at"#,
    )
    .bind(tenant)
    .bind(attendance_id)
    .bind(employee.id)
    .bind(body.requested_in)
    .bind(body.requested_out)
    .bind(reason)
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_corrections(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<CorrectionListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<CorrectionRequest>>>> {
    require(&user, "attendance.view")?;
    let (_, per_page) = query.page.validated()?;
    let (all, ids) = scope(&clients, &user).await?;
    let rows = sqlx::query_as::<_, CorrectionRequest>(
        r#"SELECT id, attendance_id, employee_id, requested_in, requested_out, reason, status,
                  requested_by, decided_by, decided_at, decision_note, created_at
           FROM att.correction_requests
           WHERE tenant_id = $1
             AND ($2::boolean = true OR employee_id = ANY($3))
             AND ($4::text IS NULL OR status = $4)
           ORDER BY created_at DESC LIMIT $5 OFFSET $6"#,
    )
    .bind(user.tenant_id())
    .bind(all)
    .bind(&ids)
    .bind(query.status)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn decide_correction(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
    Json(body): Json<DecisionBody>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "attendance.approve")?;
    let decision = body.decision.to_lowercase();
    if decision != "approve" && decision != "reject" {
        return Err(ApiError::Validation(
            "decision must be approve or reject".into(),
        ));
    }
    let tenant = user.tenant_id();
    let elevated = is_elevated(&user.0.roles);
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let correction = sqlx::query_as::<_, CorrectionRequest>(
        r#"SELECT id, attendance_id, employee_id, requested_in, requested_out, reason, status,
                  requested_by, decided_by, decided_at, decision_note, created_at
           FROM att.correction_requests WHERE id = $1 AND tenant_id = $2 FOR UPDATE"#,
    )
    .bind(id)
    .bind(tenant)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    if correction.status != "pending" {
        return Err(ApiError::Conflict("correction is no longer pending".into()));
    }
    if correction.requested_by == user.user_id() {
        return Err(ApiError::Forbidden);
    }
    let manager_user_id = resolve_manager(&clients, tenant, correction.employee_id).await;
    if !elevated && manager_user_id != Some(user.user_id()) {
        return Err(ApiError::Forbidden);
    }

    let new_status = if decision == "approve" {
        "approved"
    } else {
        "rejected"
    };
    if decision == "approve" {
        let (in_at, out_at, work_date): (
            Option<DateTime<Utc>>,
            Option<DateTime<Utc>>,
            chrono::NaiveDate,
        ) = sqlx::query_as(
            r#"SELECT COALESCE($2, check_in_at), COALESCE($3, check_out_at), work_date
               FROM att.attendance_records WHERE id = $1 AND tenant_id = $4 FOR UPDATE"#,
        )
        .bind(correction.attendance_id)
        .bind(correction.requested_in)
        .bind(correction.requested_out)
        .bind(tenant)
        .fetch_one(&mut *tx)
        .await
        .map_err(map_db_error)?;
        if !policy::validate_times(in_at, out_at) {
            return Err(ApiError::Validation(
                "corrected times would put checkout before check-in".into(),
            ));
        }
        let (policy, _) =
            shifts::effective_policy(&db, tenant, correction.employee_id, work_date).await?;
        let minutes = match (in_at, out_at) {
            (Some(start), Some(end)) => Some(policy::worked_minutes(start, end)),
            _ => None,
        };
        let status = minutes.map(|m| policy::day_status(&policy, m));
        sqlx::query(
            r#"UPDATE att.attendance_records
               SET check_in_at = $2, check_out_at = $3, worked_minutes = $4,
                   status = COALESCE($5, status), source = 'manual', updated_at = now()
               WHERE id = $1 AND tenant_id = $6"#,
        )
        .bind(correction.attendance_id)
        .bind(in_at)
        .bind(out_at)
        .bind(minutes.map(|m| m as i32))
        .bind(status)
        .bind(tenant)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    }

    sqlx::query(
        r#"UPDATE att.correction_requests
           SET status = $2, decided_by = $3, decided_at = now(), decision_note = $4
           WHERE id = $1 AND tenant_id = $5"#,
    )
    .bind(id)
    .bind(new_status)
    .bind(user.user_id())
    .bind(body.note.as_deref())
    .bind(tenant)
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    enqueue_event(
        &mut *tx,
        tenant,
        "attendance_correction",
        id,
        "attendance.correction_decided",
        serde_json::json!({ "status": new_status, "recipient_id": correction.requested_by }),
    )
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(
        serde_json::json!({ "id": id, "status": new_status }),
    )))
}
