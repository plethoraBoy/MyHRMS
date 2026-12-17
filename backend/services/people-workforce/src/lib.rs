//! Library target of the people-workforce deployable: the same API routers the
//! binary serves, mountable by integration tests.

pub mod modules;
pub mod openapi;

use axum::Router;
use hrms_database::Db;
use hrms_security::JwtConfig;

/// Every API router the binary serves (health/metrics endpoints excluded).
pub fn api_router(db: Db, jwt: JwtConfig, internal_token: String) -> Router {
    Router::new()
        .merge(hrms_employee::api::domain_router(
            db.clone(),
            jwt.clone(),
            internal_token.clone(),
        ))
        .merge(hrms_leave::api::domain_router(
            db.clone(),
            jwt.clone(),
            internal_token.clone(),
        ))
        .merge(hrms_attendance::api::domain_router(
            db.clone(),
            jwt.clone(),
            internal_token.clone(),
        ))
        .merge(hrms_onboarding::api::domain_router(
            db.clone(),
            jwt.clone(),
            internal_token,
        ))
        .merge(modules::workforce::routes(db.clone(), jwt.clone()))
        .merge(modules::locations::routes(db, jwt))
}
