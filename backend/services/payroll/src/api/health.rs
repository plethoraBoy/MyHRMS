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
        "payroll",
        env!("CARGO_PKG_VERSION"),
        &[
            "/api/v1/payroll/components",
            "/api/v1/payroll/salaries",
            "/api/v1/payroll/runs",
            "/api/v1/payroll/runs/{id}",
            "/api/v1/payroll/runs/{id}/process",
            "/api/v1/payroll/runs/{id}/approve",
            "/api/v1/payroll/runs/{id}/finalize",
            "/api/v1/payroll/runs/{id}/reverse",
            "/api/v1/payroll/payslips",
            "/api/v1/payroll/payslips/{id}",
            "/api/v1/payroll/statutory-settings",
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
