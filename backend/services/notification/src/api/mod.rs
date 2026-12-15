mod dto;
mod health;
mod notifications;
mod preferences;
mod templates;

pub(crate) use templates::render_template;

use axum::Router;
use axum::extract::Extension;
use axum::routing::{get, post};
use hrms_database::Db;
use hrms_security::JwtConfig;

pub fn domain_router(db: Db, jwt: JwtConfig) -> Router {
    let pools = hrms_database::TenantPools::new(db.clone(), 5);
    Router::new()
        .route(
            "/api/v1/notifications/openapi.json",
            get(health::openapi_docs),
        )



        .route("/api/v1/notifications", get(notifications::list))
        .route(
            "/api/v1/notifications/preferences",
            get(preferences::get_preferences).put(preferences::put_preferences),
        )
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
        .route(
            "/api/v1/notifications/dead-letters/{id}/replay",
            post(notifications::replay_dead_letter),
        )
        .route(
            "/api/v1/notifications/templates",
            get(templates::list_templates).post(templates::upsert_template),
        )
        .route(
            "/api/v1/notifications/templates/preview",
            post(templates::preview_template),
        )
        .route(
            "/api/v1/notifications/templates/{id}",
            axum::routing::delete(templates::delete_template),
        )
        .layer(axum::middleware::from_fn(
            hrms_database::tenant_db_middleware,
        ))
        .layer(axum::extract::DefaultBodyLimit::max(2 * 1024 * 1024))
        .layer(axum::middleware::from_fn(hrms_common::request_log))
        .layer(axum::middleware::from_fn(hrms_common::request_timeout))
        .layer(Extension(db))
        .layer(Extension(jwt))
        .layer(Extension(pools))
}

/// Full standalone router (health + domain), used by this service's own binary.
pub fn router(db: Db, jwt: JwtConfig) -> Router {
    domain_router(db, jwt)
        .route("/healthz", get(health::healthz))
        .route("/health/live", get(health::healthz))
        .route("/readyz", get(health::readyz))
        .route("/health/ready", get(health::readyz))
        .route("/metrics", get(health::metrics))
}
