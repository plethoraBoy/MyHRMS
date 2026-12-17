use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use chrono::{DateTime, NaiveDate, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, PageRequest, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

/// A workforce-plan position. `filled_count` counts current employees whose
/// designation matches the position title (and department, when set).
#[derive(Debug, Serialize, FromRow)]
pub(super) struct PositionRow {
    pub id: Uuid,
    pub company_id: Uuid,
    pub department_id: Option<Uuid>,
    pub title: String,
    pub level: String,
    pub headcount_planned: i32,
    pub filled_count: i64,
    pub annual_budget: Option<Decimal>,
    pub currency: String,
    pub status: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct ContractorRow {
    pub id: Uuid,
    pub company_id: Uuid,
    pub vendor_name: String,
    pub worker_name: String,
    pub role_title: String,
    pub manager_employee_id: Option<Uuid>,
    pub start_date: NaiveDate,
    pub end_date: NaiveDate,
    pub daily_rate: Decimal,
    pub currency: String,
    pub status: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct PositionCreate {
    pub company_id: Uuid,
    pub department_id: Option<Uuid>,
    pub title: String,
    pub level: Option<String>,
    pub headcount_planned: i32,
    pub annual_budget: Option<Decimal>,
    pub currency: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct PositionUpdate {
    pub headcount_planned: Option<i32>,
    pub annual_budget: Option<Decimal>,
    pub status: Option<String>,
    pub level: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct PositionQuery {
    pub company_id: Option<Uuid>,
    #[serde(flatten)]
    pub page: PageRequest,
}

#[derive(Debug, Deserialize)]
pub(super) struct ContractorCreate {
    pub company_id: Uuid,
    pub vendor_name: String,
    pub worker_name: String,
    pub role_title: String,
    pub manager_employee_id: Option<Uuid>,
    pub start_date: NaiveDate,
    pub end_date: NaiveDate,
    pub daily_rate: Decimal,
    pub currency: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ContractorStatusBody {
    pub status: String,
}

const POSITION_SELECT: &str = r#"
    SELECT p.id, p.company_id, p.department_id, p.title, p.level,
           p.headcount_planned,
           (SELECT count(*) FROM emp.employees e
             WHERE e.tenant_id = p.tenant_id
               AND e.designation = p.title
               AND (p.department_id IS NULL OR e.department_id = p.department_id)) AS filled_count,
           p.annual_budget, p.currency, p.status, p.created_at, p.updated_at
    FROM org.positions p
    WHERE p.tenant_id = $1
"#;

pub(super) async fn create_position(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<PositionCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<PositionRow>>)> {
    require(&user, "workforce.manage")?;
    if body.headcount_planned < 0 {
        return Err(ApiError::Validation(
            "headcount_planned cannot be negative".into(),
        ));
    }
    let company_ok: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM org.companies WHERE id = $1 AND tenant_id = $2)",
    )
    .bind(body.company_id)
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    if !company_ok {
        return Err(ApiError::Validation(
            "company not found in your tenant".into(),
        ));
    }
    if let Some(department_id) = body.department_id {
        let dept_ok: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM org.departments WHERE id = $1 AND tenant_id = $2 AND company_id = $3)",
        )
        .bind(department_id)
        .bind(user.tenant_id())
        .bind(body.company_id)
        .fetch_one(&db)
        .await
        .map_err(map_db_error)?;
        if !dept_ok {
            return Err(ApiError::Validation(
                "department not found in this company".into(),
            ));
        }
    }
    let inserted: (Uuid,) = sqlx::query_as(
        r#"INSERT INTO org.positions
           (tenant_id, company_id, department_id, title, level, headcount_planned, annual_budget, currency)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id"#,
    )
    .bind(user.tenant_id())
    .bind(body.company_id)
    .bind(body.department_id)
    .bind(non_empty(&body.title, "title")?)
    .bind(body.level.unwrap_or_default())
    .bind(body.headcount_planned)
    .bind(body.annual_budget)
    .bind(body.currency.unwrap_or_else(|| "INR".into()))
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    let row = fetch_position(&db, user.tenant_id(), inserted.0).await?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn fetch_position(db: &Db, tenant_id: Uuid, id: Uuid) -> ApiResult<PositionRow> {
    sqlx::query_as::<_, PositionRow>(sqlx::AssertSqlSafe(format!(
        "{POSITION_SELECT} AND p.id = $2"
    )))
    .bind(tenant_id)
    .bind(id)
    .fetch_optional(db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)
}

pub(super) async fn list_positions(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(query): Query<PositionQuery>,
) -> ApiResult<Json<ApiResponse<Vec<PositionRow>>>> {
    require(&user, "workforce.view")?;
    let (page, per_page) = query.page.validated()?;
    let offset = (page - 1) * per_page;
    let rows = sqlx::query_as::<_, PositionRow>(sqlx::AssertSqlSafe(format!(
        "{POSITION_SELECT} AND ($2::uuid IS NULL OR p.company_id = $2) \
         ORDER BY p.title LIMIT $3 OFFSET $4"
    )))
    .bind(user.tenant_id())
    .bind(query.company_id)
    .bind(per_page)
    .bind(offset)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn update_position(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<PositionUpdate>,
) -> ApiResult<Json<ApiResponse<PositionRow>>> {
    require(&user, "workforce.manage")?;
    if let Some(status) = &body.status
        && !matches!(status.as_str(), "active" | "frozen" | "closed")
    {
        return Err(ApiError::Validation(
            "status must be active, frozen or closed".into(),
        ));
    }
    if let Some(planned) = body.headcount_planned
        && planned < 0
    {
        return Err(ApiError::Validation(
            "headcount_planned cannot be negative".into(),
        ));
    }
    let updated = sqlx::query(
        r#"UPDATE org.positions SET
             headcount_planned = COALESCE($3, headcount_planned),
             annual_budget = COALESCE($4, annual_budget),
             status = COALESCE($5, status),
             level = COALESCE($6, level),
             updated_at = now()
           WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(body.headcount_planned)
    .bind(body.annual_budget)
    .bind(body.status)
    .bind(body.level)
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    if updated.rows_affected() == 0 {
        return Err(ApiError::NotFound);
    }
    Ok(Json(ApiResponse::new(
        fetch_position(&db, user.tenant_id(), id).await?,
    )))
}

pub(super) async fn create_contractor(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<ContractorCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<ContractorRow>>)> {
    require(&user, "workforce.manage")?;
    if body.end_date < body.start_date {
        return Err(ApiError::Validation(
            "end_date cannot be before start_date".into(),
        ));
    }
    if body.daily_rate < Decimal::ZERO {
        return Err(ApiError::Validation("daily_rate cannot be negative".into()));
    }
    let company_ok: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM org.companies WHERE id = $1 AND tenant_id = $2)",
    )
    .bind(body.company_id)
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    if !company_ok {
        return Err(ApiError::Validation(
            "company not found in your tenant".into(),
        ));
    }
    if let Some(manager_id) = body.manager_employee_id {
        let manager_ok: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM emp.employees WHERE id = $1 AND tenant_id = $2)",
        )
        .bind(manager_id)
        .bind(user.tenant_id())
        .fetch_one(&db)
        .await
        .map_err(map_db_error)?;
        if !manager_ok {
            return Err(ApiError::Validation(
                "manager not found in your tenant".into(),
            ));
        }
    }
    let row = sqlx::query_as::<_, ContractorRow>(
        r#"INSERT INTO org.contractor_engagements
           (tenant_id, company_id, vendor_name, worker_name, role_title,
            manager_employee_id, start_date, end_date, daily_rate, currency)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
           RETURNING id, company_id, vendor_name, worker_name, role_title,
                     manager_employee_id, start_date, end_date, daily_rate,
                     currency, status, created_at, updated_at"#,
    )
    .bind(user.tenant_id())
    .bind(body.company_id)
    .bind(non_empty(&body.vendor_name, "vendor_name")?)
    .bind(non_empty(&body.worker_name, "worker_name")?)
    .bind(non_empty(&body.role_title, "role_title")?)
    .bind(body.manager_employee_id)
    .bind(body.start_date)
    .bind(body.end_date)
    .bind(body.daily_rate)
    .bind(body.currency.unwrap_or_else(|| "INR".into()))
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_contractors(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(query): Query<PositionQuery>,
) -> ApiResult<Json<ApiResponse<Vec<ContractorRow>>>> {
    require(&user, "workforce.view")?;
    let (page, per_page) = query.page.validated()?;
    let offset = (page - 1) * per_page;
    let rows = sqlx::query_as::<_, ContractorRow>(
        r#"SELECT id, company_id, vendor_name, worker_name, role_title,
                  manager_employee_id, start_date, end_date, daily_rate,
                  currency, status, created_at, updated_at
           FROM org.contractor_engagements
           WHERE tenant_id = $1 AND ($2::uuid IS NULL OR company_id = $2)
           ORDER BY end_date LIMIT $3 OFFSET $4"#,
    )
    .bind(user.tenant_id())
    .bind(query.company_id)
    .bind(per_page)
    .bind(offset)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn set_contractor_status(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<ContractorStatusBody>,
) -> ApiResult<Json<ApiResponse<ContractorRow>>> {
    require(&user, "workforce.manage")?;
    if !matches!(body.status.as_str(), "active" | "ended" | "cancelled") {
        return Err(ApiError::Validation(
            "status must be active, ended or cancelled".into(),
        ));
    }
    let updated = sqlx::query(
        "UPDATE org.contractor_engagements SET status = $3, updated_at = now() WHERE id = $1 AND tenant_id = $2",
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
    let row = sqlx::query_as::<_, ContractorRow>(
        r#"SELECT id, company_id, vendor_name, worker_name, role_title,
                  manager_employee_id, start_date, end_date, daily_rate,
                  currency, status, created_at, updated_at
           FROM org.contractor_engagements WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}

/// Routes extracted from the organization service during consolidation;
/// identical paths/methods/handlers, layered like the other domain routers.
pub fn routes(db: hrms_database::Db, jwt: hrms_security::JwtConfig) -> axum::Router {
    let pools = hrms_database::TenantPools::new(db.clone(), 5);
    axum::Router::new()
        .route(
            "/api/v1/workforce/positions",
            axum::routing::post(create_position).get(list_positions),
        )
        .route(
            "/api/v1/workforce/positions/{id}",
            axum::routing::patch(update_position),
        )
        .route(
            "/api/v1/workforce/contractors",
            axum::routing::post(create_contractor).get(list_contractors),
        )
        .route(
            "/api/v1/workforce/contractors/{id}/status",
            axum::routing::post(set_contractor_status),
        )
        .layer(axum::middleware::from_fn(
            hrms_database::tenant_db_middleware,
        ))
        .layer(axum::extract::DefaultBodyLimit::max(2 * 1024 * 1024))
        .layer(axum::middleware::from_fn(hrms_common::request_log))
        .layer(axum::middleware::from_fn(hrms_common::request_timeout))
        .layer(axum::Extension(db))
        .layer(axum::Extension(jwt))
        .layer(axum::Extension(pools))
}
