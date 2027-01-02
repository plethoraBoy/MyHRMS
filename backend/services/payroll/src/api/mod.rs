mod benefits;
mod dto;
mod health;
mod journal;
mod masters;
mod payslip_pdf;
mod payslips;
mod runs;
mod statutory;

use axum::Router;
use axum::extract::Extension;
use axum::routing::{get, post};
use hrms_common::{ApiError, ApiResponse};
use hrms_database::{Db, map_db_error};
use hrms_security::JwtConfig;
use uuid::Uuid;

use crate::domain::PayrollError;

#[derive(Clone)]
pub(super) struct Clients {
    pub(super) employee_url: String,
    pub(super) internal_token: String,
}

pub fn domain_router(db: Db, jwt: JwtConfig, internal_token: String) -> Router {
    let employee_url =
        std::env::var("EMPLOYEE_URL").unwrap_or_else(|_| "http://employee:8083".into());
    domain_router_with_employee_url(db, jwt, internal_token, employee_url)
}

/// Same router as [`domain_router`] but with the employee directory URL
/// injected, so tests can point it at a local stub.
pub fn domain_router_with_employee_url(
    db: Db,
    jwt: JwtConfig,
    internal_token: String,
    employee_url: String,
) -> Router {
    let clients = Clients {
        employee_url,
        internal_token,
    };
    let pools = hrms_database::TenantPools::new(db.clone(), 5);
    Router::new()
        .route("/api/v1/payroll/openapi.json", get(health::openapi_docs))
        .route(
            "/api/v1/payroll/components",
            get(masters::list_components).post(masters::create_component),
        )
        .route(
            "/api/v1/payroll/components/seed-defaults",
            post(masters::seed_default_components),
        )
        .route(
            "/api/v1/payroll/components/{id}",
            axum::routing::patch(masters::update_component).delete(masters::delete_component),
        )
        .route(
            "/api/v1/payroll/salaries",
            get(masters::list_salaries).post(masters::create_salary),
        )
        .route(
            "/api/v1/payroll/salaries/import",
            post(masters::import_salaries),
        )
        .route(
            "/api/v1/payroll/runs",
            get(runs::list_runs).post(runs::create_run),
        )
        .route("/api/v1/payroll/runs/{id}", get(runs::get_run))
        .route("/api/v1/payroll/runs/{id}/process", post(runs::process_run))
        .route("/api/v1/payroll/runs/{id}/approve", post(runs::approve_run))
        .route(
            "/api/v1/payroll/runs/{id}/finalize",
            post(runs::finalize_run),
        )
        .route("/api/v1/payroll/runs/{id}/reverse", post(runs::reverse_run))
        .route("/api/v1/payroll/runs/{id}/reset", post(runs::reset_run))
        .route(
            "/api/v1/payroll/runs/{id}/payslips.csv",
            get(payslips::export_run_payslips),
        )
        .route(
            "/api/v1/payroll/runs/{id}/journal.csv",
            get(journal::export_run_journal),
        )
        .route(
            "/api/v1/payroll/cycles",
            get(runs::list_runs).post(runs::create_run),
        )
        .route("/api/v1/payroll/cycles/{id}", get(runs::get_run))
        .route(
            "/api/v1/payroll/cycles/{id}/process",
            post(runs::process_run),
        )
        .route(
            "/api/v1/payroll/cycles/{id}/approve",
            post(runs::approve_run),
        )
        .route(
            "/api/v1/payroll/cycles/{id}/finalize",
            post(runs::finalize_run),
        )
        .route(
            "/api/v1/payroll/cycles/{id}/reverse",
            post(runs::reverse_run),
        )
        .route("/api/v1/payroll/cycles/{id}/reset", post(runs::reset_run))
        .route(
            "/api/v1/payroll/cycles/{id}/payslips.csv",
            get(payslips::export_run_payslips),
        )
        .route("/api/v1/payroll/payslips", get(payslips::list_payslips))
        .route(
            "/api/v1/payroll/payslips/{id}",
            get(payslips::get_payslip).delete(payslips::delete_payslip),
        )
        .route(
            "/api/v1/payroll/payslips/{id}/pdf",
            get(payslips::get_payslip_pdf),
        )
        .route(
            "/api/v1/payroll/statutory-settings",
            get(masters::list_statutory).post(masters::upsert_statutory),
        )
        .route(
            "/api/v1/payroll/statutory/preview",
            post(statutory::preview_statutory),
        )
        .route(
            "/api/v1/payroll/benefits/plans",
            get(benefits::list_plans).post(benefits::create_plan),
        )
        .route(
            "/api/v1/payroll/benefits/enrollments",
            get(benefits::list_enrollments).post(benefits::create_enrollment),
        )
        .route(
            "/api/v1/payroll/benefits/enrollments/{id}/status",
            post(benefits::set_enrollment_status),
        )
        .layer(axum::middleware::from_fn(
            hrms_database::tenant_db_middleware,
        ))
        .layer(axum::extract::DefaultBodyLimit::max(2 * 1024 * 1024))
        .layer(axum::middleware::from_fn(hrms_common::request_log))
        .layer(axum::middleware::from_fn(hrms_common::request_timeout))
        .layer(Extension(db))
        .layer(Extension(jwt))
        .layer(Extension(clients))
        .layer(Extension(pools))
}

fn to_api(error: PayrollError) -> ApiError {
    match error {
        PayrollError::NotFound => ApiError::NotFound,
        PayrollError::InvalidTransition(from) => {
            ApiError::Conflict(format!("invalid payroll state transition from {from}"))
        }
        PayrollError::NoPayrollData => ApiError::Validation(
            "no payroll data: configure salary components and employee salaries first".into(),
        ),
        PayrollError::InvalidComponent => {
            ApiError::Validation("salary component configuration is invalid".into())
        }
        PayrollError::DirectoryUnavailable => ApiError::Internal,
        PayrollError::SeparationOfDuties => ApiError::Forbidden,
        PayrollError::Database(error) => map_db_error(error),
    }
}

async fn resolve_employee_id(clients: &Clients, tenant: Uuid, user_id: Uuid) -> Option<Uuid> {
    #[derive(serde::Deserialize)]
    struct EmployeeInfo {
        id: Uuid,
    }
    let url = format!(
        "{}/internal/employees/by-user/{}?tenant_id={}",
        clients.employee_url, user_id, tenant
    );
    let response = reqwest::Client::new()
        .get(url)
        .header("x-internal-token", &clients.internal_token)
        .send()
        .await
        .ok()?;
    if !response.status().is_success() {
        return None;
    }
    response
        .json::<ApiResponse<EmployeeInfo>>()
        .await
        .ok()
        .map(|p| p.data.id)
}

/// Full standalone router (health + domain), used by this service's own binary.
pub fn router(db: Db, jwt: JwtConfig, internal_token: String) -> Router {
    let employee_url =
        std::env::var("EMPLOYEE_URL").unwrap_or_else(|_| "http://employee:8083".into());
    router_with_employee_url(db, jwt, internal_token, employee_url)
}

/// Full router with the employee directory URL injected, for tests.
pub fn router_with_employee_url(
    db: Db,
    jwt: JwtConfig,
    internal_token: String,
    employee_url: String,
) -> Router {
    with_health(domain_router_with_employee_url(
        db,
        jwt,
        internal_token,
        employee_url,
    ))
}

fn with_health(router: Router) -> Router {
    router
        .route("/healthz", get(health::healthz))
        .route("/health/live", get(health::healthz))
        .route("/readyz", get(health::readyz))
        .route("/health/ready", get(health::readyz))
        .route("/metrics", get(health::metrics))
}
