mod analytics;
mod dto;
mod employees;
mod health;
mod internal;

use axum::Router;
use axum::extract::Extension;
use axum::routing::{get, patch, post};
use hrms_database::Db;
use hrms_security::{InternalToken, JwtConfig};

#[derive(Clone)]
pub(super) struct Clients {
    pub(super) auth_url: String,
    pub(super) org_url: String,
    pub(super) internal_token: String,
}

pub fn router(db: Db, jwt: JwtConfig, internal_token: String) -> Router {
    let clients = Clients {
        auth_url: std::env::var("AUTH_URL").unwrap_or_else(|_| "http://auth:8081".into()),
        org_url: std::env::var("ORG_URL").unwrap_or_else(|_| "http://organization:8082".into()),
        internal_token,
    };
    Router::new()
        .route("/healthz", get(health::healthz))
        .route("/api/v1/employees/openapi.json", get(health::openapi_docs))
        .route("/health/live", get(health::healthz))
        .route("/readyz", get(health::readyz))
        .route("/health/ready", get(health::readyz))
        .route("/metrics", get(health::metrics))
        .route(
            "/api/v1/employees",
            post(employees::create_employee).get(employees::list_employees),
        )
        .route(
            "/api/v1/employees/analytics",
            get(analytics::workforce_analytics),
        )
        .route("/api/v1/employees/{id}", get(employees::get_employee))
        .route(
            "/api/v1/employees/{id}/status",
            patch(employees::update_status),
        )
        .route(
            "/api/v1/employees/{id}/transfer",
            patch(employees::transfer),
        )
        .route("/internal/employees/{id}", get(internal::internal_employee))
        .route("/internal/employees", get(internal::internal_list))
        .route(
            "/internal/employees/by-user/{user_id}",
            get(internal::internal_by_user),
        )
        .route(
            "/internal/employees/{id}/manager",
            get(internal::internal_manager),
        )
        .route(
            "/internal/employees/{id}/reports",
            get(internal::internal_reports),
        )
        .layer(axum::middleware::from_fn(
            hrms_database::tenant_db_middleware,
        ))
        .layer(Extension(db))
        .layer(Extension(jwt))
        .layer(Extension(InternalToken(clients.internal_token.clone())))
        .layer(Extension(clients))
}
