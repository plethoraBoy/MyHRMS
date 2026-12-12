use axum::Json;
use axum::extract::Extension;
use axum::http::StatusCode;
use hrms_database::{Db, health};

/// Liveness: the process is up. Dependencies are checked by readyz instead,
/// so a database outage cannot restart-loop healthy instances.
pub(super) async fn healthz() -> StatusCode {
    StatusCode::OK
}

pub(super) async fn readyz(Extension(db): Extension<Db>) -> StatusCode {
    if health(&db).await {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    }
}

/// Prometheus-style pool/database metrics for observability dashboards.
pub(super) async fn metrics(Extension(db): Extension<Db>) -> String {
    let size = db.size();
    let idle = db.num_idle();
    format!(
        "# TYPE hrms_db_pool_connections gauge\nhrms_db_pool_connections {size}\n# TYPE hrms_db_pool_idle gauge\nhrms_db_pool_idle {idle}\n"
    )
}

pub(super) async fn openapi_docs() -> Json<serde_json::Value> {
    crate::openapi::handle(crate::openapi::spec(
        "auth",
        env!("CARGO_PKG_VERSION"),
        &[
            "/api/v1/auth/login",
            "/api/v1/auth/refresh",
            "/api/v1/auth/logout",
            "/api/v1/auth/me",
            "/api/v1/auth/change-password",
            "/api/v1/auth/sessions",
            "/api/v1/auth/sessions/{id}",
            "/api/v1/auth/audit",
            "/api/v1/auth/access/users",
            "/api/v1/auth/access/roles",
            "/api/v1/auth/access/permissions",
            "/api/v1/auth/access/users/{id}/roles",
            "/api/v1/auth/access/users/{id}/roles/{role}",
            "/api/v1/auth/access/users/{id}/permissions",
            "/api/v1/auth/access/users/{id}/permissions/{code}",
            "/api/v1/auth/access/users/{id}/grant-all-permissions",
            "/api/v1/auth/access/roles/{name}",
            "/api/v1/auth/mfa/status",
            "/api/v1/auth/mfa/enroll",
            "/api/v1/auth/mfa/activate",
            "/api/v1/auth/mfa/disable",
        ],
    ))
    .await
}
