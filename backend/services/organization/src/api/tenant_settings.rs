use axum::Json;
use axum::extract::Extension;
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};
use serde::Deserialize;
use serde_json::Value;

fn valid_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 64
        && key.chars().next().is_some_and(|c| c.is_ascii_lowercase())
        && key
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '_' | '.'))
}

/// Tenant-scoped settings (branding, locale defaults). Reads are available to
/// any signed-in tenant user (the shell needs branding); writes require
/// organization.manage. Keys are namespaced by convention (brand.*).
pub(super) async fn list_settings(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    let rows: Vec<(String, String)> = sqlx::query_as(
        "SELECT key, value FROM org.tenant_settings WHERE tenant_id = $1 ORDER BY key",
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let mut map = serde_json::Map::new();
    for (key, value) in rows {
        map.insert(key, Value::String(value));
    }
    Ok(Json(ApiResponse::new(Value::Object(map))))
}

#[derive(Debug, Deserialize)]
pub(super) struct SettingsPut {
    pub values: std::collections::HashMap<String, String>,
}

pub(super) async fn put_settings(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<SettingsPut>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    require(&user, "organization.manage")?;
    if body.values.len() > 50 {
        return Err(ApiError::Validation(
            "at most 50 settings per request".into(),
        ));
    }
    let mut tx = db.begin().await.map_err(map_db_error)?;
    for (key, value) in &body.values {
        if !valid_key(key) {
            return Err(ApiError::Validation(format!("invalid settings key: {key}")));
        }
        if value.len() > 2000 {
            return Err(ApiError::Validation(format!(
                "value for {key} exceeds 2000 characters"
            )));
        }
        sqlx::query(
            r#"INSERT INTO org.tenant_settings (tenant_id, key, value)
               VALUES ($1,$2,$3)
               ON CONFLICT (tenant_id, key)
               DO UPDATE SET value = EXCLUDED.value, updated_at = now()"#,
        )
        .bind(user.tenant_id())
        .bind(key)
        .bind(value)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    }
    tx.commit().await.map_err(map_db_error)?;
    list_settings(user, Extension(db)).await
}
