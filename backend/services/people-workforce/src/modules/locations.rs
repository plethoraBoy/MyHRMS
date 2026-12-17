use axum::Json;
use axum::extract::{Extension, Path};
use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Serialize, FromRow)]
pub(super) struct LocationRow {
    pub id: Uuid,
    pub name: String,
    pub code: String,
    pub city: String,
    pub country_code: Option<String>,
    pub timezone: String,
    pub is_active: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct LocationCreate {
    pub name: String,
    pub code: String,
    pub city: Option<String>,
    pub country_code: Option<String>,
    pub timezone: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct LocationUpdate {
    pub name: Option<String>,
    pub city: Option<String>,
    pub country_code: Option<String>,
    pub timezone: Option<String>,
    pub is_active: Option<bool>,
}

fn valid_country(raw: &Option<String>) -> ApiResult<Option<String>> {
    match raw {
        Some(value) => {
            let code = value.trim().to_uppercase();
            if code.len() != 2 || !code.bytes().all(|b| b.is_ascii_alphabetic()) {
                return Err(ApiError::Validation(
                    "country_code must be two letters".into(),
                ));
            }
            Ok(Some(code))
        }
        None => Ok(None),
    }
}

const LOCATION_SELECT: &str = r#"SELECT id, name, code, city, country_code, timezone, is_active, created_at, updated_at
FROM org.locations"#;

pub(super) async fn list_locations(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<LocationRow>>>> {
    require(&user, "employee.view")?;
    let rows = sqlx::query_as::<_, LocationRow>(sqlx::AssertSqlSafe(format!(
        "{LOCATION_SELECT} WHERE tenant_id = $1 AND is_active ORDER BY name"
    )))
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn create_location(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<LocationCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<LocationRow>>)> {
    require(&user, "organization.manage")?;
    let row = sqlx::query_as::<_, LocationRow>(
        r#"INSERT INTO org.locations (tenant_id, name, code, city, country_code, timezone)
           VALUES ($1,$2,$3,$4,$5,$6)
           RETURNING id, name, code, city, country_code, timezone, is_active, created_at, updated_at"#,
    )
    .bind(user.tenant_id())
    .bind(non_empty(&body.name, "name")?)
    .bind(non_empty(&body.code, "code")?.to_uppercase())
    .bind(body.city.clone().unwrap_or_default())
    .bind(valid_country(&body.country_code)?)
    .bind(body.timezone.clone().filter(|t| !t.trim().is_empty()).unwrap_or_else(|| "UTC".into()))
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn update_location(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<LocationUpdate>,
) -> ApiResult<Json<ApiResponse<LocationRow>>> {
    require(&user, "organization.manage")?;
    let name = match &body.name {
        Some(v) => Some(non_empty(v, "name")?),
        None => None,
    };
    let row = sqlx::query_as::<_, LocationRow>(
        r#"UPDATE org.locations
           SET name = COALESCE($3, name),
               city = COALESCE($4, city),
               country_code = COALESCE($5, country_code),
               timezone = COALESCE($6, timezone),
               is_active = COALESCE($7, is_active),
               updated_at = now()
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, name, code, city, country_code, timezone, is_active, created_at, updated_at"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(name)
    .bind(body.city.clone())
    .bind(valid_country(&body.country_code)?)
    .bind(body.timezone.clone())
    .bind(body.is_active)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(row)))
}

/// Soft delete: locations are deactivated, never destroyed, so historical
/// references (and a future employee-location assignment) stay intact.
pub(super) async fn delete_location(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    require(&user, "organization.manage")?;
    let affected = sqlx::query(
        "UPDATE org.locations SET is_active = false, updated_at = now() WHERE id = $1 AND tenant_id = $2 AND is_active",
    )
    .bind(id)
    .bind(user.tenant_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?
    .rows_affected();
    if affected == 0 {
        return Err(ApiError::NotFound);
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct DesignationRow {
    pub id: Uuid,
    pub name: String,
    pub level: Option<i32>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct DesignationCreate {
    pub name: String,
    pub level: Option<i32>,
}

pub(super) async fn list_designations(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<DesignationRow>>>> {
    require(&user, "employee.view")?;
    let rows = sqlx::query_as::<_, DesignationRow>(
        "SELECT id, name, level, created_at FROM org.designations WHERE tenant_id = $1 ORDER BY level NULLS LAST, name",
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn create_designation(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<DesignationCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<DesignationRow>>)> {
    require(&user, "organization.manage")?;
    let row = sqlx::query_as::<_, DesignationRow>(
        r#"INSERT INTO org.designations (tenant_id, name, level)
           VALUES ($1,$2,$3)
           RETURNING id, name, level, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(non_empty(&body.name, "name")?)
    .bind(body.level)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn delete_designation(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    require(&user, "organization.manage")?;
    let affected = sqlx::query("DELETE FROM org.designations WHERE id = $1 AND tenant_id = $2")
        .bind(id)
        .bind(user.tenant_id())
        .execute(&db)
        .await
        .map_err(map_db_error)?
        .rows_affected();
    if affected == 0 {
        return Err(ApiError::NotFound);
    }
    Ok(StatusCode::NO_CONTENT)
}

/// Routes extracted from the organization service during consolidation;
/// identical paths/methods/handlers, layered like the other domain routers.
pub fn routes(db: hrms_database::Db, jwt: hrms_security::JwtConfig) -> axum::Router {
    let pools = hrms_database::TenantPools::new(db.clone(), 5);
    axum::Router::new()
        .route(
            "/api/v1/organization/locations",
            axum::routing::get(list_locations).post(create_location),
        )
        .route(
            "/api/v1/organization/locations/{id}",
            axum::routing::patch(update_location).delete(delete_location),
        )
        .route(
            "/api/v1/organization/designations",
            axum::routing::get(list_designations).post(create_designation),
        )
        .route(
            "/api/v1/organization/designations/{id}",
            axum::routing::delete(delete_designation),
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
