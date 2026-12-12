use axum::Json;
use axum::extract::Extension;
use axum::http::StatusCode;
use hrms_database::{Db, health};

/// Prometheus-style pool/database metrics for observability dashboards.
pub(super) async fn metrics(Extension(db): Extension<Db>) -> String {
    let size = db.size();
    let idle = db.num_idle();
    format!(
        "# TYPE hrms_db_pool_connections gauge\\nhrms_db_pool_connections {size}\\n# TYPE hrms_db_pool_idle gauge\\nhrms_db_pool_idle {idle}\\n"
    )
}

pub(super) async fn openapi_docs() -> Json<serde_json::Value> {
    crate::openapi::handle(crate::openapi::spec(
        "performance",
        env!("CARGO_PKG_VERSION"),
        &[
            "/api/v1/performance/cycles",
            "/api/v1/performance/me",
            "/api/v1/performance/cycles/{id}/status",
            "/api/v1/performance/competencies",
            "/api/v1/performance/goals",
            "/api/v1/performance/goals/{id}",
            "/api/v1/performance/reviews",
            "/api/v1/performance/reviews/{id}",
            "/api/v1/performance/reviews/{id}/self",
            "/api/v1/performance/reviews/{id}/manager",
            "/api/v1/performance/reviews/{id}/feedback",
            "/api/v1/performance/reviews/{id}/competencies",
        ],
    ))
    .await
}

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
