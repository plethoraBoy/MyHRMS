use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, PageRequest, non_empty};
use hrms_database::{Db, enqueue_event, health, map_db_error};
use hrms_security::{AuthUser, JwtConfig, require};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use crate::domain::{OfferStatus, StageInfo, StageKind, can_move};

// ------------------------------------------------------------------- records

#[derive(Debug, Serialize, FromRow)]
struct StageRow {
    key: String,
    label: String,
    position: i32,
    kind: String,
}

#[derive(Debug, Serialize, FromRow)]
struct RequisitionRow {
    id: Uuid,
    company_id: Uuid,
    department_id: Option<Uuid>,
    title: String,
    description: String,
    employment_type: String,
    openings: i32,
    status: String,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
struct CandidateRow {
    id: Uuid,
    first_name: String,
    last_name: String,
    email: String,
    phone: Option<String>,
    source: String,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
struct ApplicationRow {
    id: Uuid,
    requisition_id: Uuid,
    candidate_id: Uuid,
    stage: String,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
struct InterviewRow {
    id: Uuid,
    application_id: Uuid,
    scheduled_at: DateTime<Utc>,
    mode: String,
    interviewer_id: Option<Uuid>,
    feedback: Option<String>,
    rating: Option<i32>,
    outcome: String,
}

#[derive(Debug, Serialize, FromRow)]
struct OfferRow {
    id: Uuid,
    application_id: Uuid,
    position_title: String,
    salary_amount: Decimal,
    currency: String,
    status: String,
    created_at: DateTime<Utc>,
}

// ------------------------------------------------------------------ requests

#[derive(Debug, Deserialize)]
struct RequisitionCreate {
    company_id: Uuid,
    department_id: Option<Uuid>,
    title: String,
    description: Option<String>,
    employment_type: Option<String>,
    openings: Option<i32>,
}

#[derive(Debug, Deserialize)]
struct StatusChange {
    status: String,
}

#[derive(Debug, Deserialize)]
struct CandidateCreate {
    first_name: String,
    last_name: String,
    email: String,
    phone: Option<String>,
    source: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ApplicationCreate {
    requisition_id: Uuid,
    candidate_id: Uuid,
}

#[derive(Debug, Deserialize)]
struct StageChange {
    stage: String,
}

#[derive(Debug, Deserialize)]
struct InterviewCreate {
    scheduled_at: DateTime<Utc>,
    mode: Option<String>,
    interviewer_id: Option<Uuid>,
}

#[derive(Debug, Deserialize)]
struct Feedback {
    feedback: String,
    rating: i32,
    outcome: String,
}

#[derive(Debug, Deserialize)]
struct OfferCreate {
    position_title: String,
    salary_amount: Decimal,
    currency: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ListQuery {
    requisition_id: Option<Uuid>,
    stage: Option<String>,
    status: Option<String>,
    #[serde(flatten)]
    page: PageRequest,
}

pub fn router(db: Db, jwt: JwtConfig) -> Router {
    Router::new()
        .route("/healthz", get(healthz))
        .route("/api/v1/recruitment/openapi.json", get(openapi_docs))
        .route("/health/live", get(healthz))
        .route("/readyz", get(readyz))
        .route("/health/ready", get(readyz))
        .route("/metrics", get(metrics))
        .route("/api/v1/recruitment/stages", get(list_stages))
        .route(
            "/api/v1/recruitment/requisitions",
            get(list_requisitions).post(create_requisition),
        )
        .route(
            "/api/v1/recruitment/requisitions/{id}",
            get(get_requisition),
        )
        .route(
            "/api/v1/recruitment/requisitions/{id}/status",
            post(set_requisition_status),
        )
        .route(
            "/api/v1/recruitment/candidates",
            get(list_candidates).post(create_candidate),
        )
        .route(
            "/api/v1/recruitment/applications",
            get(list_applications).post(create_application),
        )
        .route(
            "/api/v1/recruitment/applications/{id}/stage",
            post(move_stage),
        )
        .route(
            "/api/v1/recruitment/applications/{id}/interviews",
            get(list_interviews).post(schedule_interview),
        )
        .route(
            "/api/v1/recruitment/interviews/{id}/feedback",
            post(record_feedback),
        )
        .route(
            "/api/v1/recruitment/applications/{id}/offers",
            get(list_offers).post(create_offer),
        )
        .route(
            "/api/v1/recruitment/offers/{id}/status",
            post(set_offer_status),
        )
        .layer(axum::middleware::from_fn(
            hrms_database::tenant_db_middleware,
        ))
        .layer(Extension(db))
        .layer(Extension(jwt))
}

/// Prometheus-style pool/database metrics for observability dashboards.
async fn metrics(Extension(db): Extension<Db>) -> String {
    let size = db.size();
    let idle = db.num_idle();
    format!(
        "# TYPE hrms_db_pool_connections gauge\\nhrms_db_pool_connections {size}\\n# TYPE hrms_db_pool_idle gauge\\nhrms_db_pool_idle {idle}\\n"
    )
}

async fn openapi_docs() -> Json<serde_json::Value> {
    crate::openapi::handle(crate::openapi::spec(
        "recruitment",
        env!("CARGO_PKG_VERSION"),
        &[
            "/api/v1/recruitment/stages",
            "/api/v1/recruitment/requisitions",
            "/api/v1/recruitment/requisitions/{id}",
            "/api/v1/recruitment/requisitions/{id}/status",
            "/api/v1/recruitment/candidates",
            "/api/v1/recruitment/applications",
            "/api/v1/recruitment/applications/{id}/stage",
            "/api/v1/recruitment/applications/{id}/interviews",
            "/api/v1/recruitment/interviews/{id}/feedback",
            "/api/v1/recruitment/applications/{id}/offers",
            "/api/v1/recruitment/offers/{id}/status",
        ],
    ))
    .await
}
async fn healthz(Extension(db): Extension<Db>) -> StatusCode {
    if health(&db).await {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    }
}
async fn readyz(Extension(db): Extension<Db>) -> StatusCode {
    if health(&db).await {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    }
}

/// Resolves the tenant's effective stages: platform defaults overridden by
/// tenant-specific rows with the same key.
async fn effective_stages(db: &Db, tenant: Uuid) -> ApiResult<Vec<StageInfo>> {
    let rows: Vec<(String, i32, String)> = sqlx::query_as(
        r#"SELECT key, position, kind FROM recruit.stages
           WHERE tenant_id IS NULL OR tenant_id = $1
           ORDER BY tenant_id NULLS FIRST, key"#,
    )
    .bind(tenant)
    .fetch_all(db)
    .await
    .map_err(map_db_error)?;
    let mut map: std::collections::BTreeMap<String, StageInfo> = std::collections::BTreeMap::new();
    for (key, position, kind) in rows {
        if let Some(kind) = StageKind::parse(&kind) {
            map.insert(
                key.clone(),
                StageInfo {
                    key,
                    position,
                    kind,
                },
            );
        }
    }
    Ok(map.into_values().collect())
}

async fn stage_by_key(db: &Db, tenant: Uuid, key: &str) -> ApiResult<StageInfo> {
    effective_stages(db, tenant)
        .await?
        .into_iter()
        .find(|stage| stage.key == key)
        .ok_or_else(|| ApiError::Validation(format!("unknown recruitment stage '{key}'")))
}

async fn hired_stage_key(db: &Db, tenant: Uuid) -> ApiResult<String> {
    effective_stages(db, tenant)
        .await?
        .into_iter()
        .find(|stage| stage.kind == StageKind::Hired)
        .map(|stage| stage.key)
        .ok_or(ApiError::Internal)
}

async fn list_stages(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<StageRow>>>> {
    require(&user, "recruitment.view")?;
    let rows = sqlx::query_as::<_, StageRow>(
        r#"SELECT DISTINCT ON (key) key, label, position, kind
           FROM recruit.stages
           WHERE tenant_id IS NULL OR tenant_id = $1
           ORDER BY key, tenant_id NULLS LAST"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

// -------------------------------------------------------------- requisitions

async fn create_requisition(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<RequisitionCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<RequisitionRow>>)> {
    require(&user, "recruitment.manage")?;
    let title = non_empty(&body.title, "title")?;
    let openings = body.openings.unwrap_or(1);
    if openings < 1 {
        return Err(ApiError::Validation("openings must be at least 1".into()));
    }
    let company: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM org.companies WHERE id = $1 AND tenant_id = $2")
            .bind(body.company_id)
            .bind(user.tenant_id())
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?;
    if company.is_none() {
        return Err(ApiError::Validation(
            "company not found in your tenant".into(),
        ));
    }
    let row = sqlx::query_as::<_, RequisitionRow>(
        r#"INSERT INTO recruit.requisitions
           (tenant_id, company_id, department_id, title, description, employment_type, openings, requested_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           RETURNING id, company_id, department_id, title, description, employment_type, openings, status, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(body.company_id)
    .bind(body.department_id)
    .bind(title)
    .bind(body.description.unwrap_or_default())
    .bind(body.employment_type.unwrap_or_else(|| "full_time".into()))
    .bind(openings)
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn list_requisitions(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(query): Query<ListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<RequisitionRow>>>> {
    require(&user, "recruitment.view")?;
    let (_, per_page) = query.page.validated()?;
    let rows = sqlx::query_as::<_, RequisitionRow>(
        r#"SELECT id, company_id, department_id, title, description, employment_type, openings, status, created_at
           FROM recruit.requisitions
           WHERE tenant_id = $1 AND ($2::text IS NULL OR status = $2)
           ORDER BY created_at DESC LIMIT $3 OFFSET $4"#,
    )
    .bind(user.tenant_id())
    .bind(query.status)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn get_requisition(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "recruitment.view")?;
    let requisition = sqlx::query_as::<_, RequisitionRow>(
        r#"SELECT id, company_id, department_id, title, description, employment_type, openings, status, created_at
           FROM recruit.requisitions WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    let applications: Vec<ApplicationRow> = sqlx::query_as(
        r#"SELECT id, requisition_id, candidate_id, stage, created_at
           FROM recruit.applications WHERE tenant_id = $1 AND requisition_id = $2 ORDER BY created_at"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "requisition": requisition, "applications": applications
    }))))
}

async fn set_requisition_status(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<StatusChange>,
) -> ApiResult<Json<ApiResponse<RequisitionRow>>> {
    require(&user, "recruitment.manage")?;
    if !["draft", "open", "on_hold", "closed"].contains(&body.status.as_str()) {
        return Err(ApiError::Validation("invalid requisition status".into()));
    }
    let row = sqlx::query_as::<_, RequisitionRow>(
        r#"UPDATE recruit.requisitions SET status = $3, updated_at = now()
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, company_id, department_id, title, description, employment_type, openings, status, created_at"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(&body.status)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(row)))
}

// ---------------------------------------------------------------- candidates

async fn create_candidate(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CandidateCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<CandidateRow>>)> {
    require(&user, "recruitment.manage")?;
    let email = non_empty(&body.email, "email")?.to_lowercase();
    if !email.contains('@') {
        return Err(ApiError::Validation("valid email required".into()));
    }
    let row = sqlx::query_as::<_, CandidateRow>(
        r#"INSERT INTO recruit.candidates (tenant_id, first_name, last_name, email, phone, source)
           VALUES ($1,$2,$3,$4,$5,$6)
           RETURNING id, first_name, last_name, email, phone, source, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(non_empty(&body.first_name, "first_name")?)
    .bind(non_empty(&body.last_name, "last_name")?)
    .bind(email)
    .bind(body.phone)
    .bind(body.source.unwrap_or_else(|| "direct".into()))
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn list_candidates(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(query): Query<ListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<CandidateRow>>>> {
    require(&user, "recruitment.view")?;
    let (_, per_page) = query.page.validated()?;
    let rows = sqlx::query_as::<_, CandidateRow>(
        r#"SELECT id, first_name, last_name, email, phone, source, created_at
           FROM recruit.candidates WHERE tenant_id = $1
           ORDER BY created_at DESC LIMIT $2 OFFSET $3"#,
    )
    .bind(user.tenant_id())
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

// -------------------------------------------------------------- applications

async fn create_application(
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

async fn list_applications(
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

async fn move_stage(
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
    let row = sqlx::query_as::<_, ApplicationRow>(
        r#"UPDATE recruit.applications SET stage = $3, updated_at = now()
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, requisition_id, candidate_id, stage, created_at"#,
    )
    .bind(id)
    .bind(tenant)
    .bind(&to.key)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}

// ---------------------------------------------------------------- interviews

async fn schedule_interview(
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

async fn list_interviews(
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

async fn record_feedback(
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

// -------------------------------------------------------------------- offers

async fn create_offer(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<OfferCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<OfferRow>>)> {
    require(&user, "recruitment.manage")?;
    if body.salary_amount <= Decimal::ZERO {
        return Err(ApiError::Validation(
            "salary_amount must be positive".into(),
        ));
    }
    let application: Option<String> = sqlx::query_scalar(
        "SELECT stage FROM recruit.applications WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let application = application.ok_or(ApiError::NotFound)?;
    let stage = stage_by_key(&db, user.tenant_id(), &application).await?;
    if stage.kind != StageKind::Pipeline {
        return Err(ApiError::Conflict(
            "application is already in a terminal stage".into(),
        ));
    }
    let currency = body.currency.unwrap_or_else(|| "INR".into()).to_uppercase();
    if currency.len() != 3 {
        return Err(ApiError::Validation(
            "currency must be a 3-letter code".into(),
        ));
    }
    let row = sqlx::query_as::<_, OfferRow>(
        r#"INSERT INTO recruit.offers
           (tenant_id, application_id, position_title, salary_amount, currency, created_by)
           VALUES ($1,$2,$3,$4,$5,$6)
           RETURNING id, application_id, position_title, salary_amount, currency, status, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(non_empty(&body.position_title, "position_title")?)
    .bind(body.salary_amount)
    .bind(currency)
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn list_offers(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<OfferRow>>>> {
    require(&user, "recruitment.view")?;
    let rows = sqlx::query_as::<_, OfferRow>(
        r#"SELECT id, application_id, position_title, salary_amount, currency, status, created_at
           FROM recruit.offers WHERE tenant_id = $1 AND application_id = $2 ORDER BY created_at DESC"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn set_offer_status(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<StatusChange>,
) -> ApiResult<Json<ApiResponse<OfferRow>>> {
    let tenant = user.tenant_id();
    let target = OfferStatus::parse(&body.status)
        .ok_or_else(|| ApiError::Validation("invalid offer status".into()))?;
    // Approval is a separate permission from day-to-day management.
    if matches!(target, OfferStatus::Approved | OfferStatus::Rejected) {
        require(&user, "recruitment.approve")?;
    } else {
        require(&user, "recruitment.manage")?;
    }

    let mut tx = db.begin().await.map_err(map_db_error)?;
    let (offer_status, application_id): (String, Uuid) = sqlx::query_as(
        "SELECT status, application_id FROM recruit.offers WHERE id = $1 AND tenant_id = $2 FOR UPDATE",
    )
    .bind(id)
    .bind(tenant)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    let from = OfferStatus::parse(&offer_status).ok_or(ApiError::Internal)?;
    if !from.can_move_to(target) {
        return Err(ApiError::Conflict(format!(
            "cannot move offer from '{}' to '{}'",
            from.as_str(),
            target.as_str()
        )));
    }

    let row = sqlx::query_as::<_, OfferRow>(
        r#"UPDATE recruit.offers
           SET status = $3,
               decided_by = CASE WHEN $3 IN ('approved','rejected') THEN $4 ELSE decided_by END,
               decided_at = CASE WHEN $3 IN ('approved','rejected') THEN now() ELSE decided_at END,
               updated_at = now()
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, application_id, position_title, salary_amount, currency, status, created_at"#,
    )
    .bind(id)
    .bind(tenant)
    .bind(target.as_str())
    .bind(user.user_id())
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    // Accepting an offer is the only event that hires someone: the pipeline
    // follows it instead of relying on the user to move the card.
    if target == OfferStatus::Accepted {
        let hired = hired_stage_key(&db, tenant).await?;
        sqlx::query("UPDATE recruit.applications SET stage = $3, updated_at = now() WHERE id = $1 AND tenant_id = $2")
            .bind(application_id)
            .bind(tenant)
            .bind(hired)
            .execute(&mut *tx)
            .await
            .map_err(map_db_error)?;
    }
    enqueue_event(
        &mut *tx,
        tenant,
        "offer",
        id,
        "recruitment.offer_status_changed",
        serde_json::json!({ "status": target.as_str(), "application_id": application_id }),
    )
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}
