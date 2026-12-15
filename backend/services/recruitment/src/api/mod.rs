mod applications;
mod candidates;
mod dto;
mod health;
mod offers;
mod requisitions;
mod stages;

use axum::Router;
use axum::extract::Extension;
use axum::routing::{get, post};
use hrms_database::Db;
use hrms_security::JwtConfig;

pub fn domain_router(db: Db, jwt: JwtConfig) -> Router {
    let pools = hrms_database::TenantPools::new(db.clone(), 5);
    Router::new()
        .route(
            "/api/v1/recruitment/openapi.json",
            get(health::openapi_docs),
        )



        .route("/api/v1/recruitment/stages", get(stages::list_stages))
        .route(
            "/api/v1/recruitment/requisitions",
            get(requisitions::list_requisitions).post(requisitions::create_requisition),
        )
        .route(
            "/api/v1/recruitment/requisitions/{id}",
            get(requisitions::get_requisition),
        )
        .route(
            "/api/v1/recruitment/requisitions/{id}/status",
            post(requisitions::set_requisition_status),
        )
        .route(
            "/api/v1/recruitment/candidates",
            get(candidates::list_candidates).post(candidates::create_candidate),
        )
        .route(
            "/api/v1/recruitment/applications",
            get(applications::list_applications).post(applications::create_application),
        )
        .route(
            "/api/v1/recruitment/applications/{id}/stage",
            post(applications::move_stage),
        )
        .route(
            "/api/v1/recruitment/applications/{id}/interviews",
            get(applications::list_interviews).post(applications::schedule_interview),
        )
        .route(
            "/api/v1/recruitment/interviews/{id}/feedback",
            post(applications::record_feedback),
        )
        .route(
            "/api/v1/recruitment/applications/{id}/offers",
            get(offers::list_offers).post(offers::create_offer),
        )
        .route(
            "/api/v1/recruitment/offers/{id}/status",
            post(offers::set_offer_status),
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
