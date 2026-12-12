use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use chrono::{DateTime, NaiveDate, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, PageRequest, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, is_elevated, require};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use super::{Clients, resolve_employee_id, scope};

#[derive(Debug, Serialize, FromRow)]
pub(super) struct RecognitionRowOut {
    pub id: Uuid,
    pub giver_employee_id: Uuid,
    pub receiver_employee_id: Uuid,
    pub category: String,
    pub message: String,
    pub points: i32,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct SurveyRowOut {
    pub id: Uuid,
    pub title: String,
    pub description: String,
    pub status: String,
    pub opens_on: Option<NaiveDate>,
    pub closes_on: Option<NaiveDate>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct ResponseRowOut {
    pub id: Uuid,
    pub survey_id: Uuid,
    pub employee_id: Uuid,
    pub score: i32,
    pub comment: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct SkillRowOut {
    pub id: Uuid,
    pub employee_id: Uuid,
    pub skill: String,
    pub proficiency: i32,
    pub assessed_on: NaiveDate,
    pub notes: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct SuccessionRowOut {
    pub id: Uuid,
    pub position_title: String,
    pub candidate_employee_id: Uuid,
    pub readiness: String,
    pub notes: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct RecognitionCreate {
    pub receiver_employee_id: Uuid,
    pub category: Option<String>,
    pub message: String,
    pub points: Option<i32>,
}

#[derive(Debug, Deserialize)]
pub(super) struct SurveyCreate {
    pub title: String,
    pub description: Option<String>,
    pub opens_on: Option<NaiveDate>,
    pub closes_on: Option<NaiveDate>,
}

#[derive(Debug, Deserialize)]
pub(super) struct SurveyStatusBody {
    pub status: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct ResponseCreate {
    pub score: i32,
    pub comment: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct SkillCreate {
    pub employee_id: Uuid,
    pub skill: String,
    pub proficiency: i32,
    pub assessed_on: Option<NaiveDate>,
    pub notes: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct SkillQuery {
    pub employee_id: Uuid,
}

#[derive(Debug, Deserialize)]
pub(super) struct SuccessionCreate {
    pub position_title: String,
    pub candidate_employee_id: Uuid,
    pub readiness: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ListPage {
    #[serde(flatten)]
    pub page: PageRequest,
}

async fn my_employee_id(clients: &Clients, user: &AuthUser) -> ApiResult<Uuid> {
    resolve_employee_id(clients, user.tenant_id(), user.user_id())
        .await
        .ok_or(ApiError::Forbidden)
}

async fn employee_exists(db: &Db, tenant_id: Uuid, employee_id: Uuid) -> ApiResult<bool> {
    sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM emp.employees WHERE id = $1 AND tenant_id = $2)",
    )
    .bind(employee_id)
    .bind(tenant_id)
    .fetch_one(db)
    .await
    .map_err(map_db_error)
}

pub(super) async fn create_recognition(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Json(body): Json<RecognitionCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<RecognitionRowOut>>)> {
    require(&user, "engagement.view")?;
    let giver = my_employee_id(&clients, &user).await?;
    if body.receiver_employee_id == giver {
        return Err(ApiError::Validation("you cannot recognize yourself".into()));
    }
    if !employee_exists(&db, user.tenant_id(), body.receiver_employee_id).await? {
        return Err(ApiError::Validation(
            "receiver employee not found in your tenant".into(),
        ));
    }
    let points = body.points.unwrap_or(10);
    if !(0..=1000).contains(&points) {
        return Err(ApiError::Validation("points must be 0-1000".into()));
    }
    let row = sqlx::query_as::<_, RecognitionRowOut>(
        r#"INSERT INTO perf.recognitions
           (tenant_id, giver_employee_id, receiver_employee_id, category, message, points)
           VALUES ($1,$2,$3,$4,$5,$6)
           RETURNING id, giver_employee_id, receiver_employee_id, category, message, points, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(giver)
    .bind(body.receiver_employee_id)
    .bind(body.category.unwrap_or_else(|| "peer".into()))
    .bind(non_empty(&body.message, "message")?)
    .bind(points)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_recognitions(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<ListPage>,
) -> ApiResult<Json<ApiResponse<Vec<RecognitionRowOut>>>> {
    require(&user, "engagement.view")?;
    let (_, per_page) = query.page.validated()?;
    let scoped = scope(&clients, &user).await?;
    let ids = scoped.clone().unwrap_or_default();
    let rows = sqlx::query_as::<_, RecognitionRowOut>(
        r#"SELECT id, giver_employee_id, receiver_employee_id, category, message, points, created_at
           FROM perf.recognitions
           WHERE tenant_id = $1
             AND ($2::boolean = true OR giver_employee_id = ANY($3) OR receiver_employee_id = ANY($3))
           ORDER BY created_at DESC LIMIT $4 OFFSET $5"#,
    )
    .bind(user.tenant_id())
    .bind(scoped.is_none())
    .bind(&ids)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn create_survey(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<SurveyCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<SurveyRowOut>>)> {
    require(&user, "engagement.manage")?;
    if let (Some(open), Some(close)) = (body.opens_on, body.closes_on)
        && close < open
    {
        return Err(ApiError::Validation(
            "closes_on cannot be before opens_on".into(),
        ));
    }
    let row = sqlx::query_as::<_, SurveyRowOut>(
        r#"INSERT INTO perf.engagement_surveys (tenant_id, title, description, opens_on, closes_on)
           VALUES ($1,$2,$3,$4,$5)
           RETURNING id, title, description, status, opens_on, closes_on, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(non_empty(&body.title, "title")?)
    .bind(body.description.unwrap_or_default())
    .bind(body.opens_on)
    .bind(body.closes_on)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_surveys(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<SurveyRowOut>>>> {
    require(&user, "engagement.view")?;
    let rows = sqlx::query_as::<_, SurveyRowOut>(
        r#"SELECT id, title, description, status, opens_on, closes_on, created_at
           FROM perf.engagement_surveys
           WHERE tenant_id = $1 AND ($2::boolean = true OR status <> 'draft')
           ORDER BY created_at DESC"#,
    )
    .bind(user.tenant_id())
    .bind(is_elevated(&user.0.roles) || user.has("engagement.manage"))
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn set_survey_status(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<SurveyStatusBody>,
) -> ApiResult<Json<ApiResponse<SurveyRowOut>>> {
    require(&user, "engagement.manage")?;
    if !matches!(body.status.as_str(), "open" | "closed") {
        return Err(ApiError::Validation("status must be open or closed".into()));
    }
    let updated = sqlx::query(
        "UPDATE perf.engagement_surveys SET status = $3 WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(&body.status)
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    if updated.rows_affected() == 0 {
        return Err(ApiError::NotFound);
    }
    let row = sqlx::query_as::<_, SurveyRowOut>(
        r#"SELECT id, title, description, status, opens_on, closes_on, created_at
           FROM perf.engagement_surveys WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}

pub(super) async fn submit_response(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(survey_id): Path<Uuid>,
    Json(body): Json<ResponseCreate>,
) -> ApiResult<Json<ApiResponse<ResponseRowOut>>> {
    require(&user, "engagement.view")?;
    if !(1..=5).contains(&body.score) {
        return Err(ApiError::Validation("score must be 1-5".into()));
    }
    let employee_id = my_employee_id(&clients, &user).await?;
    let status: Option<String> = sqlx::query_scalar(
        "SELECT status FROM perf.engagement_surveys WHERE id = $1 AND tenant_id = $2",
    )
    .bind(survey_id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    match status.as_deref() {
        None => return Err(ApiError::NotFound),
        Some("open") => {}
        Some(other) => {
            return Err(ApiError::Conflict(format!(
                "survey is {other} and does not accept responses"
            )));
        }
    }
    let row = sqlx::query_as::<_, ResponseRowOut>(
        r#"INSERT INTO perf.engagement_responses (tenant_id, survey_id, employee_id, score, comment)
           VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (survey_id, employee_id)
           DO UPDATE SET score = EXCLUDED.score, comment = EXCLUDED.comment, updated_at = now()
           RETURNING id, survey_id, employee_id, score, comment, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(survey_id)
    .bind(employee_id)
    .bind(body.score)
    .bind(body.comment.unwrap_or_default())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}

pub(super) async fn survey_results(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(survey_id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "engagement.manage")?;
    let (count, avg): (i64, Option<f64>) = sqlx::query_as(
        r#"SELECT count(*), avg(score)::float8
           FROM perf.engagement_responses
           WHERE tenant_id = $1 AND survey_id = $2"#,
    )
    .bind(user.tenant_id())
    .bind(survey_id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "survey_id": survey_id,
        "responses": count,
        "average_score": avg,
    }))))
}

pub(super) async fn create_skill(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Json(body): Json<SkillCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<SkillRowOut>>)> {
    require(&user, "performance.view")?;
    if !(1..=5).contains(&body.proficiency) {
        return Err(ApiError::Validation("proficiency must be 1-5".into()));
    }
    if !is_elevated(&user.0.roles) && !user.has("performance.manage") {
        let mine = my_employee_id(&clients, &user).await?;
        if mine != body.employee_id {
            return Err(ApiError::Forbidden);
        }
    }
    if !employee_exists(&db, user.tenant_id(), body.employee_id).await? {
        return Err(ApiError::Validation(
            "employee not found in your tenant".into(),
        ));
    }
    let row = sqlx::query_as::<_, SkillRowOut>(
        r#"INSERT INTO perf.employee_skills
           (tenant_id, employee_id, skill, proficiency, assessed_on, assessed_by, notes)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (tenant_id, employee_id, skill)
           DO UPDATE SET proficiency = EXCLUDED.proficiency,
                         assessed_on = EXCLUDED.assessed_on,
                         assessed_by = EXCLUDED.assessed_by,
                         notes = EXCLUDED.notes
           RETURNING id, employee_id, skill, proficiency, assessed_on, notes, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(body.employee_id)
    .bind(non_empty(&body.skill, "skill")?)
    .bind(body.proficiency)
    .bind(
        body.assessed_on
            .unwrap_or_else(|| chrono::Utc::now().date_naive()),
    )
    .bind(user.user_id())
    .bind(body.notes.unwrap_or_default())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_skills(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<SkillQuery>,
) -> ApiResult<Json<ApiResponse<Vec<SkillRowOut>>>> {
    require(&user, "performance.view")?;
    if !is_elevated(&user.0.roles) && !user.has("performance.manage") {
        match scope(&clients, &user).await? {
            None => {}
            Some(ids) if ids.contains(&query.employee_id) => {}
            Some(_) => return Err(ApiError::Forbidden),
        }
    }
    let rows = sqlx::query_as::<_, SkillRowOut>(
        r#"SELECT id, employee_id, skill, proficiency, assessed_on, notes, created_at
           FROM perf.employee_skills
           WHERE tenant_id = $1 AND employee_id = $2
           ORDER BY skill"#,
    )
    .bind(user.tenant_id())
    .bind(query.employee_id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn create_succession(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<SuccessionCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<SuccessionRowOut>>)> {
    require(&user, "performance.manage")?;
    let readiness = body
        .readiness
        .unwrap_or_else(|| "development_needed".into());
    if !matches!(
        readiness.as_str(),
        "ready_now" | "ready_1_year" | "ready_2_years" | "development_needed"
    ) {
        return Err(ApiError::Validation("invalid readiness".into()));
    }
    if !employee_exists(&db, user.tenant_id(), body.candidate_employee_id).await? {
        return Err(ApiError::Validation(
            "candidate employee not found in your tenant".into(),
        ));
    }
    let row = sqlx::query_as::<_, SuccessionRowOut>(
        r#"INSERT INTO perf.succession_plans
           (tenant_id, position_title, candidate_employee_id, readiness, notes)
           VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (tenant_id, position_title, candidate_employee_id)
           DO UPDATE SET readiness = EXCLUDED.readiness, notes = EXCLUDED.notes, updated_at = now()
           RETURNING id, position_title, candidate_employee_id, readiness, notes, created_at, updated_at"#,
    )
    .bind(user.tenant_id())
    .bind(non_empty(&body.position_title, "position_title")?)
    .bind(body.candidate_employee_id)
    .bind(readiness)
    .bind(body.notes.unwrap_or_default())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_succession(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<SuccessionRowOut>>>> {
    require(&user, "performance.manage")?;
    let rows = sqlx::query_as::<_, SuccessionRowOut>(
        r#"SELECT id, position_title, candidate_employee_id, readiness, notes, created_at, updated_at
           FROM perf.succession_plans WHERE tenant_id = $1
           ORDER BY position_title, readiness"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}
