use hrms_common::{ApiError, ApiResult};
use serde_json::Value;
use sqlx::types::Json;
use uuid::Uuid;

pub async fn get<'e, E>(
    executor: E,
    tenant_id: Uuid,
    scope: &str,
    key: &str,
) -> ApiResult<Option<Value>>
where
    E: sqlx::Executor<'e, Database = sqlx::Postgres>,
{
    let row: Option<Json<Value>> = sqlx::query_scalar(
        r#"SELECT response FROM shared.idempotency_keys
           WHERE tenant_id = $1 AND scope = $2 AND key = $3"#,
    )
    .bind(tenant_id)
    .bind(scope)
    .bind(key)
    .fetch_optional(executor)
    .await
    .map_err(|_| ApiError::Internal)?;
    Ok(row.map(|Json(v)| v))
}

pub async fn put<'e, E>(
    executor: E,
    tenant_id: Uuid,
    scope: &str,
    key: &str,
    response: &Value,
) -> ApiResult<()>
where
    E: sqlx::Executor<'e, Database = sqlx::Postgres>,
{
    sqlx::query(
        r#"INSERT INTO shared.idempotency_keys (tenant_id, scope, key, response)
           VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING"#,
    )
    .bind(tenant_id)
    .bind(scope)
    .bind(key)
    .bind(Json(response))
    .execute(executor)
    .await
    .map_err(|_| ApiError::Internal)?;
    Ok(())
}

pub fn key_from_headers(headers: &axum::http::HeaderMap) -> ApiResult<String> {
    let key = headers
        .get("idempotency-key")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .trim();
    if key.is_empty() || key.len() > 120 {
        return Err(ApiError::Validation(
            "Idempotency-Key header is required (max 120 chars)".into(),
        ));
    }
    Ok(key.to_owned())
}
