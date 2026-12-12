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
        "recruitment",
        env!("CARGO_PKG_VERSION"),
        &[
            "/api/v1/recruitment/stages",
            "/api/v1/recruitment/requisitions",
            "/api/v1/recruitment/requisitions/{id}",
            "/api/v1/recruitment/requisitions/{id}/status",
            "/api/v1/recruitment/candidates",
            "/api/v1/recruitment/applications",
            "/api/v1/recruitment/applications/{id}/stage",
            "/api/v1/recruitment/applications/{id}/interviews",
            "/api/v1/recruitment/interviews/{id}/feedback",
            "/api/v1/recruitment/applications/{id}/offers",
            "/api/v1/recruitment/offers/{id}/status",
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
