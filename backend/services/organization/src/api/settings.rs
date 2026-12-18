use axum::Json;
use axum::extract::{Extension, Path};
use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::AuthUser;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;

use super::*;

#[derive(Serialize, FromRow)]
pub(super) struct PlatformSettingRow {
    key: String,
    value: String,
    updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct SettingBody {
    value: String,
}

pub(super) fn is_secret_key(key: &str) -> bool {
    let key = key.to_lowercase();
    key.contains("password")
        || key.contains("secret")
        || key.contains("token")
        || key.contains("api_key")
        || key.contains("apikey")
}

pub(super) async fn list_platform_settings(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<PlatformSettingRow>>>> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, PlatformSettingRow>(
        "SELECT key, value, updated_at FROM shared.platform_settings ORDER BY key",
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn upsert_platform_setting(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(key): Path<String>,
    Json(body): Json<SettingBody>,
) -> ApiResult<StatusCode> {
    require_platform(&user, &db).await?;
    let key = non_empty(&key, "key")?.to_owned();
    if is_secret_key(&key) {
        return Err(ApiError::Validation(
            "secret settings belong in deployment configuration, not this API".into(),
        ));
    }
    super::billing::validate_billing_setting(&key, &body.value)?;
    sqlx::query(
        r#"INSERT INTO shared.platform_settings (key, value, updated_by)
           VALUES ($1, $2, $3)
           ON CONFLICT (key) DO UPDATE
           SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()"#,
    )
    .bind(&key)
    .bind(body.value.trim())
    .bind(user.user_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    platform_audit(
        &db,
        user.user_id(),
        "platform.setting.updated",
        user.tenant_id(),
        serde_json::json!({ "key": key }),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

pub(super) async fn delete_platform_setting(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(key): Path<String>,
) -> ApiResult<StatusCode> {
    require_platform(&user, &db).await?;
    let deleted = sqlx::query("DELETE FROM shared.platform_settings WHERE key = $1")
        .bind(&key)
        .execute(&db)
        .await
        .map_err(map_db_error)?
        .rows_affected();
    if deleted == 0 {
        return Err(ApiError::NotFound);
    }
    platform_audit(
        &db,
        user.user_id(),
        "platform.setting.deleted",
        user.tenant_id(),
        serde_json::json!({ "key": key }),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}
