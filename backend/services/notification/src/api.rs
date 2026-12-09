use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, PageRequest};
use hrms_database::{Db, health, map_db_error};
use hrms_security::{AuthUser, JwtConfig};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Deserialize)]
struct ListQuery {
    unread: Option<bool>,
    #[serde(flatten)]
    page: PageRequest,
}

#[derive(Debug, Serialize, FromRow)]
struct Notification {
    id: Uuid,
    category: String,
    title: String,
    body: String,
    entity_type: Option<String>,
    entity_id: Option<Uuid>,
    read_at: Option<DateTime<Utc>>,
    created_at: DateTime<Utc>,
}

pub fn router(db: Db, jwt: JwtConfig) -> Router {
    Router::new()
        .route("/healthz", get(healthz))
        .route("/api/v1/notifications/openapi.json", get(openapi_docs))
        .route("/health/live", get(healthz))
        .route("/readyz", get(readyz))
        .route("/health/ready", get(readyz))
        .route("/metrics", get(metrics))
        .route("/api/v1/notifications", get(list))
        .route("/api/v1/notifications/unread-count", get(unread_count))
        .route("/api/v1/notifications/read-all", post(mark_all_read))
        .route("/api/v1/notifications/{id}/read", post(mark_read))
        .layer(axum::middleware::from_fn(
            hrms_database::tenant_db_middleware,
        ))
        .layer(Extension(db))
        .layer(Extension(jwt))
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
        "notification",
        env!("CARGO_PKG_VERSION"),
        &[
            "/api/v1/notifications",
            "/api/v1/notifications/unread-count",
            "/api/v1/notifications/read-all",
            "/api/v1/notifications/{id}/read",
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

async fn list(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(query): Query<ListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<Notification>>>> {
    let (_, per_page) = query.page.validated()?;
    let rows = sqlx::query_as::<_, Notification>(
        r#"SELECT id, category, title, body, entity_type, entity_id, read_at, created_at
           FROM notify.notifications
           WHERE tenant_id = $1 AND recipient_id = $2
             AND ($3::boolean = false OR read_at IS NULL)
           ORDER BY created_at DESC LIMIT $4 OFFSET $5"#,
    )
    .bind(user.tenant_id())
    .bind(user.user_id())
    .bind(query.unread.unwrap_or(false))
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn unread_count(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<i64>>> {
    let count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM notify.notifications
         WHERE tenant_id = $1 AND recipient_id = $2 AND read_at IS NULL",
    )
    .bind(user.tenant_id())
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(count)))
}

async fn mark_read(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    let updated = sqlx::query(
        r#"UPDATE notify.notifications SET read_at = now()
           WHERE id = $1 AND tenant_id = $2 AND recipient_id = $3 AND read_at IS NULL"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(user.user_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?
    .rows_affected();
    // A notification outside the caller's tenant/recipient scope is not found.
    if updated == 0 {
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM notify.notifications WHERE id = $1 AND tenant_id = $2 AND recipient_id = $3)",
        )
        .bind(id)
        .bind(user.tenant_id())
        .bind(user.user_id())
        .fetch_one(&db)
        .await
        .map_err(map_db_error)?;
        if !exists {
            return Err(ApiError::NotFound);
        }
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn mark_all_read(user: AuthUser, Extension(db): Extension<Db>) -> ApiResult<StatusCode> {
    sqlx::query(
        "UPDATE notify.notifications SET read_at = now()
         WHERE tenant_id = $1 AND recipient_id = $2 AND read_at IS NULL",
    )
    .bind(user.tenant_id())
    .bind(user.user_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    Ok(StatusCode::NO_CONTENT)
}
