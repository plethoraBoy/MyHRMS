use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use chrono::{DateTime, NaiveDate, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, PageRequest, non_empty};
use hrms_database::{Db, enqueue_event, health, map_db_error};
use hrms_security::{AuthUser, JwtConfig, is_elevated, require};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use crate::domain::{
    ReviewStatus, can_complete, can_submit_self, valid_progress, valid_rating, weights_within_limit,
};

#[derive(Clone)]
struct Clients {
    employee_url: String,
    internal_token: String,
}

#[derive(Debug, Serialize, FromRow)]
struct CycleRow {
    id: Uuid,
    name: String,
    period_start: NaiveDate,
    period_end: NaiveDate,
    status: String,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
struct CompetencyRow {
    id: Uuid,
    name: String,
    description: String,
}

#[derive(Debug, Serialize, FromRow)]
struct GoalRow {
    id: Uuid,
    cycle_id: Option<Uuid>,
    employee_id: Uuid,
    title: String,
    description: String,
    category: String,
    weight: Decimal,
    progress: Decimal,
    status: String,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
struct ReviewRow {
    id: Uuid,
    cycle_id: Uuid,
    employee_id: Uuid,
    reviewer_id: Option<Uuid>,
    self_assessment: Option<String>,
    manager_assessment: Option<String>,
    rating: Option<Decimal>,
    status: String,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
struct FeedbackRow {
    id: Uuid,
    review_id: Uuid,
    author_id: Uuid,
    kind: String,
    comment: String,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
struct CycleCreate {
    name: String,
    period_start: NaiveDate,
    period_end: NaiveDate,
}

#[derive(Debug, Deserialize)]
struct StatusChange {
    status: String,
}

#[derive(Debug, Deserialize)]
struct CompetencyCreate {
    name: String,
    description: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GoalCreate {
    cycle_id: Option<Uuid>,
    employee_id: Option<Uuid>,
    title: String,
    description: Option<String>,
    category: Option<String>,
    weight: Option<Decimal>,
}

#[derive(Debug, Deserialize)]
struct GoalUpdate {
    progress: Option<Decimal>,
    status: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ReviewCreate {
    cycle_id: Uuid,
    employee_id: Uuid,
}

#[derive(Debug, Deserialize)]
struct SelfAssessment {
    self_assessment: String,
}

#[derive(Debug, Deserialize)]
struct ManagerAssessment {
    manager_assessment: String,
    rating: Decimal,
}

#[derive(Debug, Deserialize)]
struct FeedbackCreate {
    kind: Option<String>,
    comment: String,
}

#[derive(Debug, Deserialize)]
struct CompetencyRating {
    competency_id: Uuid,
    rating: Decimal,
}

#[derive(Debug, Deserialize)]
struct ListQuery {
    employee_id: Option<Uuid>,
    cycle_id: Option<Uuid>,
    status: Option<String>,
    #[serde(flatten)]
    page: PageRequest,
}

#[derive(Debug, Deserialize)]
struct EmployeeInfo {
    id: Uuid,
}

pub fn router(db: Db, jwt: JwtConfig, internal_token: String) -> Router {
    let employee_url =
        std::env::var("EMPLOYEE_URL").unwrap_or_else(|_| "http://employee:8083".into());
    router_with_employee_url(db, jwt, internal_token, employee_url)
}

/// Same router with the employee-service location injected so tests can use a
/// contract stub instead of process environment.
pub fn router_with_employee_url(
    db: Db,
    jwt: JwtConfig,
    internal_token: String,
    employee_url: String,
) -> Router {
    let clients = Clients {
        employee_url,
        internal_token,
    };
    Router::new()
        .route("/healthz", get(healthz))
        .route("/api/v1/performance/openapi.json", get(openapi_docs))
        .route("/health/live", get(healthz))
        .route("/readyz", get(readyz))
        .route("/health/ready", get(readyz))
        .route("/metrics", get(metrics))
        .route(
            "/api/v1/performance/cycles",
            get(list_cycles).post(create_cycle),
        )
        .route("/api/v1/performance/me", get(me))
        .route(
            "/api/v1/performance/cycles/{id}/status",
            post(set_cycle_status),
        )
        .route(
            "/api/v1/performance/competencies",
            get(list_competencies).post(create_competency),
        )
        .route(
            "/api/v1/performance/goals",
            get(list_goals).post(create_goal),
        )
        .route("/api/v1/performance/goals/{id}", patch(update_goal))
        .route(
            "/api/v1/performance/reviews",
            get(list_reviews).post(create_review),
        )
        .route("/api/v1/performance/reviews/{id}", get(get_review))
        .route("/api/v1/performance/reviews/{id}/self", post(submit_self))
        .route(
            "/api/v1/performance/reviews/{id}/manager",
            post(submit_manager),
        )
        .route(
            "/api/v1/performance/reviews/{id}/feedback",
            get(list_feedback).post(add_feedback),
        )
        .route(
            "/api/v1/performance/reviews/{id}/competencies",
            post(rate_competency),
        )
        .layer(axum::middleware::from_fn(
            hrms_database::tenant_db_middleware,
        ))
        .layer(Extension(db))
        .layer(Extension(jwt))
        .layer(Extension(clients))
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
        "performance",
        env!("CARGO_PKG_VERSION"),
        &[
            "/api/v1/performance/cycles",
            "/api/v1/performance/me",
            "/api/v1/performance/cycles/{id}/status",
            "/api/v1/performance/competencies",
            "/api/v1/performance/goals",
            "/api/v1/performance/goals/{id}",
            "/api/v1/performance/reviews",
            "/api/v1/performance/reviews/{id}",
            "/api/v1/performance/reviews/{id}/self",
            "/api/v1/performance/reviews/{id}/manager",
            "/api/v1/performance/reviews/{id}/feedback",
            "/api/v1/performance/reviews/{id}/competencies",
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

async fn resolve_employee_id(clients: &Clients, tenant: Uuid, user_id: Uuid) -> Option<Uuid> {
    let url = format!(
        "{}/internal/employees/by-user/{}?tenant_id={}",
        clients.employee_url, user_id, tenant
    );
    let response = reqwest::Client::new()
        .get(url)
        .header("x-internal-token", &clients.internal_token)
        .send()
        .await
        .ok()?;
    if !response.status().is_success() {
        return None;
    }
    response
        .json::<ApiResponse<EmployeeInfo>>()
        .await
        .ok()
        .map(|p| p.data.id)
}

async fn resolve_reports(clients: &Clients, tenant: Uuid, employee_id: Uuid) -> Vec<Uuid> {
    let url = format!(
        "{}/internal/employees/{}/reports?tenant_id={}",
        clients.employee_url, employee_id, tenant
    );
    let Ok(response) = reqwest::Client::new()
        .get(url)
        .header("x-internal-token", &clients.internal_token)
        .send()
        .await
    else {
        return Vec::new();
    };
    if !response.status().is_success() {
        return Vec::new();
    }
    response
        .json::<ApiResponse<Vec<Uuid>>>()
        .await
        .map(|p| p.data)
        .unwrap_or_default()
}

async fn resolve_manager(clients: &Clients, tenant: Uuid, employee_id: Uuid) -> Option<Uuid> {
    #[derive(Deserialize)]
    struct ManagerInfo {
        manager_user_id: Option<Uuid>,
    }
    let url = format!(
        "{}/internal/employees/{}/manager?tenant_id={}",
        clients.employee_url, employee_id, tenant
    );
    let response = reqwest::Client::new()
        .get(url)
        .header("x-internal-token", &clients.internal_token)
        .send()
        .await
        .ok()?;
    if !response.status().is_success() {
        return None;
    }
    response
        .json::<ApiResponse<ManagerInfo>>()
        .await
        .ok()?
        .data
        .manager_user_id
}

/// None = whole tenant (elevated), Some = self + direct reports.
async fn scope(clients: &Clients, user: &AuthUser) -> ApiResult<Option<Vec<Uuid>>> {
    if is_elevated(&user.0.roles) {
        return Ok(None);
    }
    let mine = resolve_employee_id(clients, user.tenant_id(), user.user_id())
        .await
        .ok_or(ApiError::Forbidden)?;
    let mut ids = resolve_reports(clients, user.tenant_id(), mine).await;
    ids.push(mine);
    Ok(Some(ids))
}

fn in_scope(scope: &Option<Vec<Uuid>>, employee_id: Uuid) -> bool {
    match scope {
        None => true,
        Some(ids) => ids.contains(&employee_id),
    }
}

// --------------------------------------------------------------------- cycles

async fn me(
    user: AuthUser,
    Extension(clients): Extension<Clients>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "performance.view")?;
    let employee_id = resolve_employee_id(&clients, user.tenant_id(), user.user_id())
        .await
        .ok_or_else(|| {
            ApiError::Validation("no employee record is linked to your account".into())
        })?;
    Ok(Json(ApiResponse::new(
        serde_json::json!({ "employee_id": employee_id }),
    )))
}

async fn create_cycle(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CycleCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<CycleRow>>)> {
    require(&user, "performance.manage")?;
    if body.period_end < body.period_start {
        return Err(ApiError::Validation(
            "period_end must not precede period_start".into(),
        ));
    }
    let row = sqlx::query_as::<_, CycleRow>(
        r#"INSERT INTO perf.cycles (tenant_id, name, period_start, period_end, created_by)
           VALUES ($1,$2,$3,$4,$5) RETURNING id, name, period_start, period_end, status, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(non_empty(&body.name, "name")?)
    .bind(body.period_start)
    .bind(body.period_end)
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn list_cycles(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<CycleRow>>>> {
    require(&user, "performance.view")?;
    let rows = sqlx::query_as::<_, CycleRow>(
        r#"SELECT id, name, period_start, period_end, status, created_at
           FROM perf.cycles WHERE tenant_id = $1 ORDER BY period_start DESC"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn set_cycle_status(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<StatusChange>,
) -> ApiResult<Json<ApiResponse<CycleRow>>> {
    require(&user, "performance.manage")?;
    if !["draft", "active", "review", "calibration", "closed"].contains(&body.status.as_str()) {
        return Err(ApiError::Validation("invalid cycle status".into()));
    }
    let row = sqlx::query_as::<_, CycleRow>(
        r#"UPDATE perf.cycles SET status = $3 WHERE id = $1 AND tenant_id = $2
           RETURNING id, name, period_start, period_end, status, created_at"#,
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

// --------------------------------------------------------------- competencies

async fn list_competencies(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<CompetencyRow>>>> {
    require(&user, "performance.view")?;
    let rows = sqlx::query_as::<_, CompetencyRow>(
        r#"SELECT DISTINCT ON (name) id, name, description FROM perf.competencies
           WHERE tenant_id IS NULL OR tenant_id = $1
           ORDER BY name, tenant_id NULLS LAST"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn create_competency(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CompetencyCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<CompetencyRow>>)> {
    require(&user, "performance.manage")?;
    let row = sqlx::query_as::<_, CompetencyRow>(
        r#"INSERT INTO perf.competencies (tenant_id, name, description) VALUES ($1,$2,$3)
           RETURNING id, name, description"#,
    )
    .bind(user.tenant_id())
    .bind(non_empty(&body.name, "name")?)
    .bind(body.description.unwrap_or_default())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

// ---------------------------------------------------------------------- goals
async fn list_goals(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<ListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<GoalRow>>>> {
    require(&user, "performance.view")?;
    let (_, per_page) = query.page.validated()?;
    let scope = scope(&clients, &user).await?;
    let ids = scope.clone().unwrap_or_default();
    let rows = sqlx::query_as::<_, GoalRow>(
        r#"SELECT id, cycle_id, employee_id, title, description, category, weight, progress, status, created_at
           FROM perf.goals
           WHERE tenant_id = $1
             AND ($2::boolean = true OR employee_id = ANY($3))
             AND ($4::uuid IS NULL OR employee_id = $4)
             AND ($5::uuid IS NULL OR cycle_id = $5)
           ORDER BY created_at DESC LIMIT $6 OFFSET $7"#,
    )
    .bind(user.tenant_id())
    .bind(scope.is_none())
    .bind(&ids)
    .bind(query.employee_id)
    .bind(query.cycle_id)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn create_goal(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Json(body): Json<GoalCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<GoalRow>>)> {
    require(&user, "performance.view")?;
    let elevated = is_elevated(&user.0.roles);
    let mine = resolve_employee_id(&clients, user.tenant_id(), user.user_id()).await;
    let employee_id = match body.employee_id {
        Some(requested) if !elevated && Some(requested) != mine => return Err(ApiError::Forbidden),
        Some(requested) => requested,
        None => mine.ok_or(ApiError::Validation(
            "no employee record is linked to your account".into(),
        ))?,
    };
    let weight = body.weight.unwrap_or(Decimal::ZERO);
    if !(Decimal::ZERO..=Decimal::from(100)).contains(&weight) {
        return Err(ApiError::Validation("weight must be 0..=100".into()));
    }
    let existing: Decimal = sqlx::query_scalar(
        r#"SELECT COALESCE(sum(weight), 0) FROM perf.goals
           WHERE tenant_id = $1 AND employee_id = $2
             AND ($3::uuid IS NULL AND cycle_id IS NULL OR cycle_id = $3)"#,
    )
    .bind(user.tenant_id())
    .bind(employee_id)
    .bind(body.cycle_id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    if !weights_within_limit(existing, weight) {
        return Err(ApiError::Validation(
            "total goal weight for this cycle would exceed 100%".into(),
        ));
    }
    let row = sqlx::query_as::<_, GoalRow>(
        r#"INSERT INTO perf.goals (tenant_id, cycle_id, employee_id, title, description, category, weight)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           RETURNING id, cycle_id, employee_id, title, description, category, weight, progress, status, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(body.cycle_id)
    .bind(employee_id)
    .bind(non_empty(&body.title, "title")?)
    .bind(body.description.unwrap_or_default())
    .bind(body.category.unwrap_or_else(|| "individual".into()))
    .bind(weight)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn update_goal(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
    Json(body): Json<GoalUpdate>,
) -> ApiResult<Json<ApiResponse<GoalRow>>> {
    require(&user, "performance.view")?;
    if let Some(progress) = body.progress
        && !valid_progress(progress)
    {
        return Err(ApiError::Validation("progress must be 0..=100".into()));
    }
    if let Some(status) = &body.status
        && !["draft", "active", "achieved", "missed"].contains(&status.as_str())
    {
        return Err(ApiError::Validation("invalid goal status".into()));
    }
    let owner: Option<Uuid> =
        sqlx::query_scalar("SELECT employee_id FROM perf.goals WHERE id = $1 AND tenant_id = $2")
            .bind(id)
            .bind(user.tenant_id())
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?;
    let owner = owner.ok_or(ApiError::NotFound)?;
    if !is_elevated(&user.0.roles) {
        let mine = resolve_employee_id(&clients, user.tenant_id(), user.user_id()).await;
        if mine != Some(owner) {
            return Err(ApiError::Forbidden);
        }
    }
    let row = sqlx::query_as::<_, GoalRow>(
        r#"UPDATE perf.goals
           SET progress = COALESCE($3, progress), status = COALESCE($4, status), updated_at = now()
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, cycle_id, employee_id, title, description, category, weight, progress, status, created_at"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(body.progress)
    .bind(body.status.as_deref())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}

// -------------------------------------------------------------------- reviews

async fn list_reviews(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<ListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<ReviewRow>>>> {
    require(&user, "performance.view")?;
    let (_, per_page) = query.page.validated()?;
    let scope = scope(&clients, &user).await?;
    let ids = scope.clone().unwrap_or_default();
    let rows = sqlx::query_as::<_, ReviewRow>(
        r#"SELECT id, cycle_id, employee_id, reviewer_id, self_assessment, manager_assessment, rating, status, created_at
           FROM perf.reviews
           WHERE tenant_id = $1
             AND ($2::boolean = true OR employee_id = ANY($3))
             AND ($4::uuid IS NULL OR employee_id = $4)
             AND ($5::uuid IS NULL OR cycle_id = $5)
             AND ($6::text IS NULL OR status = $6)
           ORDER BY created_at DESC LIMIT $7 OFFSET $8"#,
    )
    .bind(user.tenant_id())
    .bind(scope.is_none())
    .bind(&ids)
    .bind(query.employee_id)
    .bind(query.cycle_id)
    .bind(query.status)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn create_review(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Json(body): Json<ReviewCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<ReviewRow>>)> {
    require(&user, "performance.manage")?;
    let cycle: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM perf.cycles WHERE id = $1 AND tenant_id = $2")
            .bind(body.cycle_id)
            .bind(user.tenant_id())
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?;
    if cycle.is_none() {
        return Err(ApiError::Validation(
            "cycle not found in your tenant".into(),
        ));
    }
    // Reviewer is the manager's user id, resolved through the employee service.
    let reviewer_id = resolve_manager(&clients, user.tenant_id(), body.employee_id).await;
    let row = sqlx::query_as::<_, ReviewRow>(
        r#"INSERT INTO perf.reviews (tenant_id, cycle_id, employee_id, reviewer_id)
           VALUES ($1,$2,$3,$4)
           RETURNING id, cycle_id, employee_id, reviewer_id, self_assessment, manager_assessment, rating, status, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(body.cycle_id)
    .bind(body.employee_id)
    .bind(reviewer_id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn get_review(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<ReviewRow>>> {
    require(&user, "performance.view")?;
    let scope = scope(&clients, &user).await?;
    let row = sqlx::query_as::<_, ReviewRow>(
        r#"SELECT id, cycle_id, employee_id, reviewer_id, self_assessment, manager_assessment, rating, status, created_at
           FROM perf.reviews WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    if !in_scope(&scope, row.employee_id) {
        return Err(ApiError::Forbidden);
    }
    Ok(Json(ApiResponse::new(row)))
}

async fn submit_self(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
    Json(body): Json<SelfAssessment>,
) -> ApiResult<Json<ApiResponse<ReviewRow>>> {
    require(&user, "performance.view")?;
    let mine = resolve_employee_id(&clients, user.tenant_id(), user.user_id())
        .await
        .ok_or(ApiError::Forbidden)?;
    let review = load_review(&db, user.tenant_id(), id).await?;
    if review.employee_id != mine {
        return Err(ApiError::Forbidden);
    }
    let status = ReviewStatus::parse(&review.status).ok_or(ApiError::Internal)?;
    if !can_submit_self(status) {
        return Err(ApiError::Conflict(
            "self-assessment was already submitted".into(),
        ));
    }
    let row = sqlx::query_as::<_, ReviewRow>(
        r#"UPDATE perf.reviews SET self_assessment = $3, status = $4, updated_at = now()
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, cycle_id, employee_id, reviewer_id, self_assessment, manager_assessment, rating, status, created_at"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(non_empty(&body.self_assessment, "self_assessment")?)
    .bind(ReviewStatus::SelfSubmitted.as_str())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}

async fn submit_manager(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<ManagerAssessment>,
) -> ApiResult<Json<ApiResponse<ReviewRow>>> {
    require(&user, "performance.review")?;
    if !valid_rating(body.rating) {
        return Err(ApiError::Validation(
            "rating must be 1.0..=5.0 in 0.1 steps".into(),
        ));
    }
    let review = load_review(&db, user.tenant_id(), id).await?;
    if !is_elevated(&user.0.roles) && review.reviewer_id != Some(user.user_id()) {
        return Err(ApiError::Forbidden);
    }
    let status = ReviewStatus::parse(&review.status).ok_or(ApiError::Internal)?;
    if !can_complete(status) {
        return Err(ApiError::Conflict("review is already completed".into()));
    }
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let row = sqlx::query_as::<_, ReviewRow>(
        r#"UPDATE perf.reviews
           SET manager_assessment = $3, rating = $4, status = $5, updated_at = now()
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, cycle_id, employee_id, reviewer_id, self_assessment, manager_assessment, rating, status, created_at"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(non_empty(&body.manager_assessment, "manager_assessment")?)
    .bind(body.rating)
    .bind(ReviewStatus::Completed.as_str())
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    enqueue_event(
        &mut *tx,
        user.tenant_id(),
        "review",
        id,
        "performance.review_completed",
        serde_json::json!({ "employee_id": review.employee_id, "rating": body.rating }),
    )
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}

async fn list_feedback(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<FeedbackRow>>>> {
    require(&user, "performance.view")?;
    let scope = scope(&clients, &user).await?;
    let review = load_review(&db, user.tenant_id(), id).await?;
    if !in_scope(&scope, review.employee_id) {
        return Err(ApiError::Forbidden);
    }
    let rows = sqlx::query_as::<_, FeedbackRow>(
        r#"SELECT id, review_id, author_id, kind, comment, created_at
           FROM perf.review_feedback WHERE tenant_id = $1 AND review_id = $2 ORDER BY created_at"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn add_feedback(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
    Json(body): Json<FeedbackCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<FeedbackRow>>)> {
    require(&user, "performance.view")?;
    let review = load_review(&db, user.tenant_id(), id).await?;
    let mine = resolve_employee_id(&clients, user.tenant_id(), user.user_id()).await;
    let elevated = is_elevated(&user.0.roles);
    let is_owner = mine == Some(review.employee_id);
    let is_reviewer = review.reviewer_id == Some(user.user_id());
    if !(elevated || is_owner || is_reviewer) {
        return Err(ApiError::Forbidden);
    }
    let kind = body.kind.unwrap_or_else(|| {
        if is_owner {
            "self".into()
        } else if is_reviewer || elevated {
            "manager".into()
        } else {
            "peer".into()
        }
    });
    if !["self", "manager", "peer"].contains(&kind.as_str()) {
        return Err(ApiError::Validation(
            "kind must be self, manager or peer".into(),
        ));
    }
    if kind == "manager" && !(is_reviewer || elevated) {
        return Err(ApiError::Forbidden);
    }
    let row = sqlx::query_as::<_, FeedbackRow>(
        r#"INSERT INTO perf.review_feedback (tenant_id, review_id, author_id, kind, comment)
           VALUES ($1,$2,$3,$4,$5)
           RETURNING id, review_id, author_id, kind, comment, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(user.user_id())
    .bind(kind)
    .bind(non_empty(&body.comment, "comment")?)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn rate_competency(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<CompetencyRating>,
) -> ApiResult<StatusCode> {
    require(&user, "performance.review")?;
    if !valid_rating(body.rating) {
        return Err(ApiError::Validation(
            "rating must be 1.0..=5.0 in 0.1 steps".into(),
        ));
    }
    let review = load_review(&db, user.tenant_id(), id).await?;
    if !is_elevated(&user.0.roles) && review.reviewer_id != Some(user.user_id()) {
        return Err(ApiError::Forbidden);
    }
    let competency: Option<(Uuid,)> = sqlx::query_as(
        "SELECT id FROM perf.competencies WHERE id = $1 AND (tenant_id IS NULL OR tenant_id = $2)",
    )
    .bind(body.competency_id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    if competency.is_none() {
        return Err(ApiError::NotFound);
    }
    sqlx::query(
        r#"INSERT INTO perf.review_competencies (tenant_id, review_id, competency_id, rating)
           VALUES ($1,$2,$3,$4)
           ON CONFLICT (review_id, competency_id) DO UPDATE SET rating = EXCLUDED.rating"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(body.competency_id)
    .bind(body.rating)
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    Ok(StatusCode::NO_CONTENT)
}

async fn load_review(db: &Db, tenant: Uuid, id: Uuid) -> ApiResult<ReviewRow> {
    sqlx::query_as::<_, ReviewRow>(
        r#"SELECT id, cycle_id, employee_id, reviewer_id, self_assessment, manager_assessment, rating, status, created_at
           FROM perf.reviews WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(tenant)
    .fetch_optional(db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)
}
