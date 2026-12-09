use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, NaiveDate, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, PageRequest, non_empty};
use hrms_database::{Db, enqueue_event, health, map_db_error};
use hrms_security::{AuthUser, JwtConfig, is_elevated, require};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use crate::domain::{EnrollmentStatus, can_transition, certification_state, valid_score};

#[derive(Clone)]
struct Clients {
    employee_url: String,
    internal_token: String,
}

#[derive(Debug, Serialize, FromRow)]
struct ProgramRow {
    id: Uuid,
    name: String,
    description: String,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
struct CourseRow {
    id: Uuid,
    program_id: Option<Uuid>,
    title: String,
    description: String,
    category: String,
    duration_minutes: i32,
    is_mandatory: bool,
    is_active: bool,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
struct SessionRow {
    id: Uuid,
    course_id: Uuid,
    starts_at: DateTime<Utc>,
    ends_at: DateTime<Utc>,
    location: String,
    facilitator: Option<String>,
    capacity: i32,
    enrolled_count: i64,
}

#[derive(Debug, Serialize, FromRow)]
struct EnrollmentRow {
    id: Uuid,
    session_id: Uuid,
    employee_id: Uuid,
    status: String,
    score: Option<Decimal>,
    completed_at: Option<DateTime<Utc>>,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
struct CertificationRow {
    id: Uuid,
    employee_id: Uuid,
    name: String,
    issuer: String,
    issued_on: NaiveDate,
    expires_on: Option<NaiveDate>,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
struct ProgramCreate {
    name: String,
    description: Option<String>,
}

#[derive(Debug, Deserialize)]
struct CourseCreate {
    program_id: Option<Uuid>,
    title: String,
    description: Option<String>,
    category: Option<String>,
    duration_minutes: Option<i32>,
    is_mandatory: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct SessionCreate {
    starts_at: DateTime<Utc>,
    ends_at: DateTime<Utc>,
    location: Option<String>,
    facilitator: Option<String>,
    capacity: Option<i32>,
}

#[derive(Debug, Deserialize)]
struct StatusUpdate {
    status: String,
    score: Option<Decimal>,
}

#[derive(Debug, Deserialize)]
struct CertificationCreate {
    employee_id: Uuid,
    name: String,
    issuer: Option<String>,
    issued_on: NaiveDate,
    expires_on: Option<NaiveDate>,
}

#[derive(Debug, Deserialize)]
struct ListQuery {
    course_id: Option<Uuid>,
    employee_id: Option<Uuid>,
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
        .route("/api/v1/learning/openapi.json", get(openapi_docs))
        .route("/health/live", get(healthz))
        .route("/readyz", get(readyz))
        .route("/health/ready", get(readyz))
        .route("/metrics", get(metrics))
        .route("/api/v1/learning/me", get(me))
        .route(
            "/api/v1/learning/programs",
            get(list_programs).post(create_program),
        )
        .route(
            "/api/v1/learning/courses",
            get(list_courses).post(create_course),
        )
        .route(
            "/api/v1/learning/courses/{id}/sessions",
            post(create_session),
        )
        .route("/api/v1/learning/sessions", get(list_sessions))
        .route("/api/v1/learning/sessions/{id}/enroll", post(enroll))
        .route("/api/v1/learning/enrollments", get(list_enrollments))
        .route(
            "/api/v1/learning/enrollments/{id}/status",
            post(update_status),
        )
        .route(
            "/api/v1/learning/certifications",
            get(list_certifications).post(create_certification),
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
        "learning",
        env!("CARGO_PKG_VERSION"),
        &[
            "/api/v1/learning/me",
            "/api/v1/learning/programs",
            "/api/v1/learning/courses",
            "/api/v1/learning/courses/{id}/sessions",
            "/api/v1/learning/sessions",
            "/api/v1/learning/sessions/{id}/enroll",
            "/api/v1/learning/enrollments",
            "/api/v1/learning/enrollments/{id}/status",
            "/api/v1/learning/certifications",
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

async fn me(
    user: AuthUser,
    Extension(clients): Extension<Clients>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "learning.view")?;
    let employee_id = resolve_employee_id(&clients, user.tenant_id(), user.user_id())
        .await
        .ok_or_else(|| {
            ApiError::Validation("no employee record is linked to your account".into())
        })?;
    Ok(Json(ApiResponse::new(
        serde_json::json!({ "employee_id": employee_id }),
    )))
}

// ------------------------------------------------------------------ programmes

async fn create_program(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<ProgramCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<ProgramRow>>)> {
    require(&user, "learning.manage")?;
    let row = sqlx::query_as::<_, ProgramRow>(
        r#"INSERT INTO learn.programs (tenant_id, name, description) VALUES ($1,$2,$3)
           RETURNING id, name, description, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(non_empty(&body.name, "name")?)
    .bind(body.description.unwrap_or_default())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn list_programs(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<ProgramRow>>>> {
    require(&user, "learning.view")?;
    let rows = sqlx::query_as::<_, ProgramRow>(
        "SELECT id, name, description, created_at FROM learn.programs WHERE tenant_id = $1 ORDER BY name",
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

// --------------------------------------------------------------------- courses

async fn create_course(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CourseCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<CourseRow>>)> {
    require(&user, "learning.manage")?;
    let duration = body.duration_minutes.unwrap_or(60);
    if duration <= 0 {
        return Err(ApiError::Validation(
            "duration_minutes must be positive".into(),
        ));
    }
    if let Some(program) = body.program_id {
        let exists: Option<Uuid> =
            sqlx::query_scalar("SELECT id FROM learn.programs WHERE id = $1 AND tenant_id = $2")
                .bind(program)
                .bind(user.tenant_id())
                .fetch_optional(&db)
                .await
                .map_err(map_db_error)?;
        if exists.is_none() {
            return Err(ApiError::Validation(
                "program not found in your tenant".into(),
            ));
        }
    }
    let row = sqlx::query_as::<_, CourseRow>(
        r#"INSERT INTO learn.courses
           (tenant_id, program_id, title, description, category, duration_minutes, is_mandatory, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           RETURNING id, program_id, title, description, category, duration_minutes, is_mandatory, is_active, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(body.program_id)
    .bind(non_empty(&body.title, "title")?)
    .bind(body.description.unwrap_or_default())
    .bind(body.category.unwrap_or_else(|| "general".into()))
    .bind(duration)
    .bind(body.is_mandatory.unwrap_or(false))
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn list_courses(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<CourseRow>>>> {
    require(&user, "learning.view")?;
    let rows = sqlx::query_as::<_, CourseRow>(
        r#"SELECT id, program_id, title, description, category, duration_minutes, is_mandatory, is_active, created_at
           FROM learn.courses WHERE tenant_id = $1 ORDER BY is_mandatory DESC, title"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

// -------------------------------------------------------------------- sessions

async fn create_session(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(course_id): Path<Uuid>,
    Json(body): Json<SessionCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<SessionRow>>)> {
    require(&user, "learning.manage")?;
    if body.ends_at <= body.starts_at {
        return Err(ApiError::Validation(
            "ends_at must be after starts_at".into(),
        ));
    }
    let capacity = body.capacity.unwrap_or(20);
    if capacity <= 0 {
        return Err(ApiError::Validation("capacity must be positive".into()));
    }
    let course: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM learn.courses WHERE id = $1 AND tenant_id = $2")
            .bind(course_id)
            .bind(user.tenant_id())
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?;
    if course.is_none() {
        return Err(ApiError::NotFound);
    }
    let row = sqlx::query_as::<_, SessionRow>(
        r#"WITH inserted AS (
             INSERT INTO learn.sessions (tenant_id, course_id, starts_at, ends_at, location, facilitator, capacity)
             VALUES ($1,$2,$3,$4,$5,$6,$7)
             RETURNING id, course_id, starts_at, ends_at, location, facilitator, capacity
           )
           SELECT id, course_id, starts_at, ends_at, location, facilitator, capacity, 0::bigint AS enrolled_count FROM inserted"#,
    )
    .bind(user.tenant_id())
    .bind(course_id)
    .bind(body.starts_at)
    .bind(body.ends_at)
    .bind(body.location.unwrap_or_else(|| "Online".into()))
    .bind(body.facilitator)
    .bind(capacity)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn list_sessions(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(query): Query<ListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<SessionRow>>>> {
    require(&user, "learning.view")?;
    let (_, per_page) = query.page.validated()?;
    let rows = sqlx::query_as::<_, SessionRow>(
        r#"SELECT s.id, s.course_id, s.starts_at, s.ends_at, s.location, s.facilitator, s.capacity,
                  (SELECT count(*) FROM learn.enrollments e
                   WHERE e.session_id = s.id AND e.status <> 'cancelled') AS enrolled_count
           FROM learn.sessions s
           WHERE s.tenant_id = $1 AND ($2::uuid IS NULL OR s.course_id = $2)
           ORDER BY s.starts_at DESC LIMIT $3 OFFSET $4"#,
    )
    .bind(user.tenant_id())
    .bind(query.course_id)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

// ----------------------------------------------------------------- enrollments

async fn enroll(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(session_id): Path<Uuid>,
) -> ApiResult<(StatusCode, Json<ApiResponse<EnrollmentRow>>)> {
    require(&user, "learning.view")?;
    let employee_id = resolve_employee_id(&clients, user.tenant_id(), user.user_id())
        .await
        .ok_or_else(|| {
            ApiError::Validation("no employee record is linked to your account".into())
        })?;

    let mut tx = db.begin().await.map_err(map_db_error)?;
    // Lock the session row so concurrent enrollments cannot oversubscribe it.
    let capacity: Option<i32> = sqlx::query_scalar(
        "SELECT capacity FROM learn.sessions WHERE id = $1 AND tenant_id = $2 FOR UPDATE",
    )
    .bind(session_id)
    .bind(user.tenant_id())
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let capacity = capacity.ok_or(ApiError::NotFound)?;
    let taken: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM learn.enrollments WHERE session_id = $1 AND status <> 'cancelled'",
    )
    .bind(session_id)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    if taken >= capacity as i64 {
        return Err(ApiError::Conflict("this session is full".into()));
    }
    let inserted = sqlx::query_as::<_, EnrollmentRow>(
        r#"INSERT INTO learn.enrollments (tenant_id, session_id, employee_id)
           VALUES ($1,$2,$3)
           ON CONFLICT (session_id, employee_id) DO NOTHING
           RETURNING id, session_id, employee_id, status, score, completed_at, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(session_id)
    .bind(employee_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let row = inserted
        .ok_or_else(|| ApiError::Conflict("you are already enrolled in this session".into()))?;
    enqueue_event(
        &mut *tx,
        user.tenant_id(),
        "enrollment",
        row.id,
        "learning.enrolled",
        serde_json::json!({ "employee_id": employee_id, "session_id": session_id }),
    )
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn list_enrollments(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<ListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<EnrollmentRow>>>> {
    require(&user, "learning.view")?;
    let (_, per_page) = query.page.validated()?;
    let scope = scope(&clients, &user).await?;
    let ids = scope.clone().unwrap_or_default();
    let rows = sqlx::query_as::<_, EnrollmentRow>(
        r#"SELECT id, session_id, employee_id, status, score, completed_at, created_at
           FROM learn.enrollments
           WHERE tenant_id = $1
             AND ($2::boolean = true OR employee_id = ANY($3))
             AND ($4::uuid IS NULL OR employee_id = $4)
           ORDER BY created_at DESC LIMIT $5 OFFSET $6"#,
    )
    .bind(user.tenant_id())
    .bind(scope.is_none())
    .bind(&ids)
    .bind(query.employee_id)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn update_status(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
    Json(body): Json<StatusUpdate>,
) -> ApiResult<Json<ApiResponse<EnrollmentRow>>> {
    require(&user, "learning.view")?;
    let target = EnrollmentStatus::parse(&body.status)
        .ok_or_else(|| ApiError::Validation("invalid enrollment status".into()))?;
    let current = sqlx::query_as::<_, EnrollmentRow>(
        r#"SELECT id, session_id, employee_id, status, score, completed_at, created_at
           FROM learn.enrollments WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;

    let from = EnrollmentStatus::parse(&current.status).ok_or(ApiError::Internal)?;
    if !can_transition(from, target) {
        return Err(ApiError::Conflict(format!(
            "cannot move enrollment from '{}' to '{}'",
            from.as_str(),
            target.as_str()
        )));
    }
    // Cancelling is self-service; recording attendance/completion is not.
    if target == EnrollmentStatus::Cancelled {
        let mine = resolve_employee_id(&clients, user.tenant_id(), user.user_id()).await;
        if mine != Some(current.employee_id) && !is_elevated(&user.0.roles) {
            return Err(ApiError::Forbidden);
        }
    } else {
        require(&user, "learning.manage")?;
    }
    let score = body.score;
    if !valid_score(score.map(|value| value.to_string().parse::<f64>().unwrap_or(-1.0))) {
        return Err(ApiError::Validation("score must be 0..=100".into()));
    }

    let row = sqlx::query_as::<_, EnrollmentRow>(
        r#"UPDATE learn.enrollments
           SET status = $3,
               score = COALESCE($4, score),
               completed_at = CASE WHEN $3 = 'completed' THEN now() ELSE completed_at END
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, session_id, employee_id, status, score, completed_at, created_at"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(target.as_str())
    .bind(score)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}

// -------------------------------------------------------------- certifications

async fn create_certification(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Json(body): Json<CertificationCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<CertificationRow>>)> {
    require(&user, "learning.manage")?;
    let employee_exists: Option<Uuid> = {
        let url = format!(
            "{}/internal/employees/{}?tenant_id={}",
            clients.employee_url,
            body.employee_id,
            user.tenant_id()
        );
        let response = reqwest::Client::new()
            .get(url)
            .header("x-internal-token", &clients.internal_token)
            .send()
            .await
            .map_err(|_| ApiError::Internal)?;
        if response.status().is_success() {
            Some(body.employee_id)
        } else {
            None
        }
    };
    if employee_exists.is_none() {
        return Err(ApiError::Validation(
            "employee not found in your tenant".into(),
        ));
    }
    if let Some(expires) = body.expires_on
        && expires < body.issued_on
    {
        return Err(ApiError::Validation(
            "expires_on must not precede issued_on".into(),
        ));
    }
    let row = sqlx::query_as::<_, CertificationRow>(
        r#"INSERT INTO learn.certifications
           (tenant_id, employee_id, name, issuer, issued_on, expires_on, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           RETURNING id, employee_id, name, issuer, issued_on, expires_on, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(body.employee_id)
    .bind(non_empty(&body.name, "name")?)
    .bind(body.issuer.unwrap_or_default())
    .bind(body.issued_on)
    .bind(body.expires_on)
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn list_certifications(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<ListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<serde_json::Value>>>> {
    require(&user, "learning.view")?;
    let (_, per_page) = query.page.validated()?;
    let scope = scope(&clients, &user).await?;
    let ids = scope.clone().unwrap_or_default();
    let rows = sqlx::query_as::<_, CertificationRow>(
        r#"SELECT id, employee_id, name, issuer, issued_on, expires_on, created_at
           FROM learn.certifications
           WHERE tenant_id = $1
             AND ($2::boolean = true OR employee_id = ANY($3))
             AND ($4::uuid IS NULL OR employee_id = $4)
           ORDER BY expires_on NULLS LAST LIMIT $5 OFFSET $6"#,
    )
    .bind(user.tenant_id())
    .bind(scope.is_none())
    .bind(&ids)
    .bind(query.employee_id)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    let today = Utc::now().date_naive();
    Ok(Json(ApiResponse::new(
        rows.into_iter()
            .map(|row| {
                let state = certification_state(row.expires_on, today);
                serde_json::json!({
                    "id": row.id, "employee_id": row.employee_id, "name": row.name,
                    "issuer": row.issuer, "issued_on": row.issued_on, "expires_on": row.expires_on,
                    "created_at": row.created_at, "state": match state {
                        crate::domain::CertificationState::Valid => "valid",
                        crate::domain::CertificationState::ExpiringSoon { .. } => "expiring_soon",
                        crate::domain::CertificationState::Expired => "expired",
                        crate::domain::CertificationState::NoExpiry => "no_expiry",
                    }
                })
            })
            .collect(),
    )))
}
