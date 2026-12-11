mod dto;
mod health;
mod notifications;

use axum::Router;
use axum::extract::Extension;
use axum::routing::{get, post};
use hrms_database::Db;
use hrms_security::JwtConfig;

pub fn router(db: Db, jwt: JwtConfig) -> Router {
    Router::new()
        .route("/healthz", get(health::healthz))
        .route(
            "/api/v1/notifications/openapi.json",
            get(health::openapi_docs),
        )
        .route("/health/live", get(health::healthz))
        .route("/readyz", get(health::readyz))
        .route("/health/ready", get(health::readyz))
        .route("/metrics", get(health::metrics))
        .route("/api/v1/notifications", get(notifications::list))
        .route(
            "/api/v1/notifications/unread-count",
            get(notifications::unread_count),
        )
        .route(
            "/api/v1/notifications/read-all",
            post(notifications::mark_all_read),
        )
        .route(
            "/api/v1/notifications/{id}/read",
            post(notifications::mark_read),
        )
        .layer(axum::middleware::from_fn(
            hrms_database::tenant_db_middleware,
        ))
        .layer(Extension(db))
        .layer(Extension(jwt))
}
