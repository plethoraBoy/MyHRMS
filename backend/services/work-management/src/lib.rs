//! Library target of the work-management deployable: the same API routers the
//! binary serves, mountable by integration tests.

pub mod modules;
pub mod openapi;

use axum::Router;
use hrms_database::Db;
use hrms_security::JwtConfig;

/// Every API router the binary serves (health/metrics endpoints excluded).
pub fn api_router(db: Db, jwt: JwtConfig, internal_token: String) -> Router {
    Router::new()
        .merge(hrms_projects::api::domain_router(
            db.clone(),
            jwt.clone(),
            internal_token.clone(),
        ))
        .merge(hrms_servicedesk::api::domain_router(
            db.clone(),
            jwt.clone(),
            internal_token,
        ))
        .merge(modules::assets::routes(db.clone(), jwt.clone()))
        .merge(modules::documents::routes(
            db,
            jwt,
            modules::document_store::DocumentStorage::from_env(),
        ))
}
