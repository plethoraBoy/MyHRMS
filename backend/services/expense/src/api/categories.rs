use axum::Json;
use axum::extract::Extension;
use axum::http::StatusCode;
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};
use rust_decimal::Decimal;

use super::dto::{CategoryCreate, CategoryRow};

pub(super) async fn create_category(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CategoryCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<CategoryRow>>)> {
    require(&user, "expense.manage")?;
    if let Some(max) = body.max_amount_per_item
        && max <= Decimal::ZERO
    {
        return Err(ApiError::Validation(
            "max_amount_per_item must be positive".into(),
        ));
    }
    let row = sqlx::query_as::<_, CategoryRow>(
        r#"INSERT INTO expense.categories (tenant_id, name, max_amount_per_item)
           VALUES ($1,$2,$3) RETURNING id, name, max_amount_per_item, is_active, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(non_empty(&body.name, "name")?)
    .bind(body.max_amount_per_item)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_categories(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<CategoryRow>>>> {
    require(&user, "expense.view")?;
    let rows = sqlx::query_as::<_, CategoryRow>(
        "SELECT id, name, max_amount_per_item, is_active, created_at FROM expense.categories WHERE tenant_id = $1 AND is_active ORDER BY name",
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}
