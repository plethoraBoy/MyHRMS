use axum::Json;
use axum::extract::Extension;
use axum::http::StatusCode;
use hrms_common::{ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};

use super::dto::{CategoryCreate, CategoryRow};

pub(super) async fn create_category(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CategoryCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<CategoryRow>>)> {
    require(&user, "servicedesk.manage")?;
    let row = sqlx::query_as::<_, CategoryRow>(
        r#"INSERT INTO servicedesk.categories (tenant_id, name, description)
           VALUES ($1,$2,$3) RETURNING id, name, description, is_active, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(non_empty(&body.name, "name")?)
    .bind(body.description.clone().unwrap_or_default())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_categories(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<CategoryRow>>>> {
    require(&user, "servicedesk.view")?;
    let rows = sqlx::query_as::<_, CategoryRow>(
        "SELECT id, name, description, is_active, created_at FROM servicedesk.categories WHERE tenant_id = $1 AND is_active ORDER BY name",
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}
