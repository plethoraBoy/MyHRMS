use axum::Json;
use axum::extract::Extension;
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::{Db, map_db_error};
use hrms_security::AuthUser;
use serde_json::Value;

pub(super) async fn get_preferences(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    let row: Option<Value> = sqlx::query_scalar(
        "SELECT preferences FROM notify.notification_preferences WHERE user_id = $1 AND tenant_id = $2",
    )
    .bind(user.user_id())
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(
        row.unwrap_or_else(|| Value::Object(Default::default())),
    )))
}

pub(super) async fn put_preferences(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<Value>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    // Stored verbatim as one JSON object; the settings UI owns the shape.
    // Bound the size so a client cannot park an arbitrary blob in the row.
    if !body.is_object() || body.to_string().len() > 16 * 1024 {
        return Err(ApiError::Validation(
            "preferences must be a JSON object under 16 KB".into(),
        ));
    }
    sqlx::query(
        r#"INSERT INTO notify.notification_preferences (user_id, tenant_id, preferences, updated_at)
           VALUES ($1, $2, $3, now())
           ON CONFLICT (user_id) DO UPDATE
             SET preferences = EXCLUDED.preferences, updated_at = now()
           WHERE notify.notification_preferences.tenant_id = EXCLUDED.tenant_id"#,
    )
    .bind(user.user_id())
    .bind(user.tenant_id())
    .bind(&body)
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(body)))
}
