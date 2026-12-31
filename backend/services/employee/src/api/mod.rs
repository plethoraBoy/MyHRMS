mod analytics;
mod bulk;
mod custom_fields;
mod dto;
mod employees;
mod health;
mod internal;

use axum::Router;
use axum::extract::Extension;
use axum::routing::{get, patch, post};
use hrms_database::Db;
use hrms_security::{InternalToken, JwtConfig};

/// Shared HTTP client for service-to-service calls. Reusing one client
/// (with its internal connection pool) across the handler's outbound calls
/// keeps TCP/TLS connections warm instead of tearing them down per request.
#[derive(Clone)]
pub(super) struct Clients {
    pub(super) http: reqwest::Client,
    pub(super) auth_url: String,
    pub(super) org_url: String,
    pub(super) internal_token: String,
}

pub fn domain_router(db: Db, jwt: JwtConfig, internal_token: String) -> Router {
    let clients = Clients {
        http: reqwest::Client::builder()
            .pool_max_idle_per_host(8)
            .timeout(std::time::Duration::from_secs(10))
            .build()
            .expect("reqwest client builds"),
        auth_url: std::env::var("AUTH_URL").unwrap_or_else(|_| "http://auth:8081".into()),
        org_url: std::env::var("ORG_URL").unwrap_or_else(|_| "http://organization:8082".into()),
        internal_token,
    };
    let pools = hrms_database::TenantPools::new(db.clone(), 5);
    Router::new()
        .route("/api/v1/employees/openapi.json", get(health::openapi_docs))
        .route(
            "/api/v1/employees",
            post(employees::create_employee).get(employees::list_employees),
        )
        .route(
            "/api/v1/employees/analytics",
            get(analytics::workforce_analytics),
        )
        .route(
            "/api/v1/employees/custom-fields",
            get(custom_fields::list_definitions).post(custom_fields::create_definition),
        )
        .route(
            "/api/v1/employees/{id}/custom-values",
            get(custom_fields::get_values).put(custom_fields::put_values),
        )
        .route("/api/v1/employees/export.csv", get(bulk::export_employees))
        .route("/api/v1/employees/import", post(bulk::import_employees))
        .route(
            "/api/v1/employees/{id}",
            get(employees::get_employee)
                .patch(employees::update_employee)
                .delete(employees::delete_employee),
        )
        .route(
            "/api/v1/employees/{id}/employment",
            get(employees::get_employment),
        )
        .route(
            "/api/v1/employees/{id}/history",
            get(employees::list_history),
        )
        .route(
            "/api/v1/employees/{id}/documents",
            get(employees::list_employee_documents),
        )
        .route(
            "/api/v1/employees/{id}/status",
            patch(employees::update_status),
        )
        .route(
            "/api/v1/employees/{id}/separations",
            post(employees::separate_employee),
        )
        .route(
            "/api/v1/employees/{id}/transfer",
            patch(employees::transfer),
        )
        .route(
            "/api/v1/employees/{id}/transfers",
            post(employees::transfer),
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
        .layer(axum::extract::DefaultBodyLimit::max(2 * 1024 * 1024))
        .layer(axum::middleware::from_fn(hrms_common::request_log))
        .layer(axum::middleware::from_fn(hrms_common::request_timeout))
        .layer(Extension(db))
        .layer(Extension(jwt))
        .layer(Extension(InternalToken(clients.internal_token.clone())))
        .layer(Extension(clients))
        .layer(Extension(pools))
}

/// Full standalone router (health + domain), used by this service's own binary.
pub fn router(db: Db, jwt: JwtConfig, internal_token: String) -> Router {
    domain_router(db, jwt, internal_token)
        .route("/healthz", get(health::healthz))
        .route("/health/live", get(health::healthz))
        .route("/readyz", get(health::readyz))
        .route("/health/ready", get(health::readyz))
        .route("/metrics", get(health::metrics))
}
