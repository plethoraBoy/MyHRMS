use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};
use uuid::Uuid;

use super::dto::{
    ApplicationCreate, ApplicationRow, Feedback, InterviewCreate, InterviewRow, ListQuery,
    StageChange,
};
use super::stages::{effective_stages, stage_by_key};
use crate::domain::{StageKind, can_move};

pub(super) async fn create_application(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<ApplicationCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<ApplicationRow>>)> {
    require(&user, "recruitment.manage")?;
    let requisition: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM recruit.requisitions WHERE id = $1 AND tenant_id = $2 AND status = 'open'",
    )
    .bind(body.requisition_id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    if requisition.is_none() {
        return Err(ApiError::Validation(
            "requisition not found or not open".into(),
        ));
    }
    let candidate: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM recruit.candidates WHERE id = $1 AND tenant_id = $2")
            .bind(body.candidate_id)
            .bind(user.tenant_id())
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?;
    if candidate.is_none() {
        return Err(ApiError::Validation(
            "candidate not found in your tenant".into(),
        ));
    }
    let first_stage = effective_stages(&db, user.tenant_id())
        .await?
        .into_iter()
        .filter(|s| s.kind == StageKind::Pipeline)
        .min_by_key(|s| s.position)
        .map(|s| s.key)
        .ok_or(ApiError::Internal)?;

    let row = sqlx::query_as::<_, ApplicationRow>(
        r#"INSERT INTO recruit.applications (tenant_id, requisition_id, candidate_id, stage)
           VALUES ($1,$2,$3,$4)
           RETURNING id, requisition_id, candidate_id, stage, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(body.requisition_id)
    .bind(body.candidate_id)
    .bind(first_stage)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_applications(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(query): Query<ListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<ApplicationRow>>>> {
    require(&user, "recruitment.view")?;
    let (_, per_page) = query.page.validated()?;
    let rows = sqlx::query_as::<_, ApplicationRow>(
        r#"SELECT id, requisition_id, candidate_id, stage, created_at
           FROM recruit.applications
           WHERE tenant_id = $1
             AND ($2::uuid IS NULL OR requisition_id = $2)
             AND ($3::text IS NULL OR stage = $3)
           ORDER BY created_at DESC LIMIT $4 OFFSET $5"#,
    )
    .bind(user.tenant_id())
    .bind(query.requisition_id)
    .bind(query.stage)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn move_stage(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<StageChange>,
) -> ApiResult<Json<ApiResponse<ApplicationRow>>> {
    require(&user, "recruitment.manage")?;
    let tenant = user.tenant_id();
    let current: Option<String> = sqlx::query_scalar(
        "SELECT stage FROM recruit.applications WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(tenant)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let current = current.ok_or(ApiError::NotFound)?;
    let from = stage_by_key(&db, tenant, &current).await?;
    let to = stage_by_key(&db, tenant, &body.stage).await?;
    if !can_move(&from, &to) {
        return Err(ApiError::Conflict(format!(
            "cannot move from '{}' to '{}'",
            from.key, to.key
        )));
    }
    // Compare-and-set on the stage we validated: a concurrent move must not
    // be silently overwritten (or skip stages).
    let row = sqlx::query_as::<_, ApplicationRow>(
        r#"UPDATE recruit.applications SET stage = $3, updated_at = now()
           WHERE id = $1 AND tenant_id = $2 AND stage = $4
           RETURNING id, requisition_id, candidate_id, stage, created_at"#,
    )
    .bind(id)
    .bind(tenant)
    .bind(&to.key)
    .bind(&current)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or_else(|| ApiError::Conflict("the application moved meanwhile; reload".into()))?;
    Ok(Json(ApiResponse::new(row)))
}

pub(super) async fn schedule_interview(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<InterviewCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<InterviewRow>>)> {
    require(&user, "recruitment.manage")?;
    let exists: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM recruit.applications WHERE id = $1 AND tenant_id = $2")
            .bind(id)
            .bind(user.tenant_id())
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?;
    if exists.is_none() {
        return Err(ApiError::NotFound);
    }
    let mode = body.mode.unwrap_or_else(|| "video".into());
    if !["video", "phone", "onsite"].contains(&mode.as_str()) {
        return Err(ApiError::Validation("invalid interview mode".into()));
    }
    let row = sqlx::query_as::<_, InterviewRow>(
        r#"INSERT INTO recruit.interviews (tenant_id, application_id, scheduled_at, mode, interviewer_id)
           VALUES ($1,$2,$3,$4,$5)
           RETURNING id, application_id, scheduled_at, mode, interviewer_id, feedback, rating, outcome"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(body.scheduled_at)
    .bind(mode)
    .bind(body.interviewer_id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_interviews(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<InterviewRow>>>> {
    require(&user, "recruitment.view")?;
    let rows = sqlx::query_as::<_, InterviewRow>(
        r#"SELECT id, application_id, scheduled_at, mode, interviewer_id, feedback, rating, outcome
           FROM recruit.interviews WHERE tenant_id = $1 AND application_id = $2 ORDER BY scheduled_at"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn record_feedback(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<Feedback>,
) -> ApiResult<Json<ApiResponse<InterviewRow>>> {
    require(&user, "recruitment.manage")?;
    if !(1..=5).contains(&body.rating) {
        return Err(ApiError::Validation("rating must be 1..=5".into()));
    }
    if !["pass", "fail"].contains(&body.outcome.as_str()) {
        return Err(ApiError::Validation("outcome must be pass or fail".into()));
    }
    let row = sqlx::query_as::<_, InterviewRow>(
        r#"UPDATE recruit.interviews SET feedback = $3, rating = $4, outcome = $5
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, application_id, scheduled_at, mode, interviewer_id, feedback, rating, outcome"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(non_empty(&body.feedback, "feedback")?)
    .bind(body.rating)
    .bind(&body.outcome)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(row)))
}
