mod accrual;
mod applications;
mod balances;
mod catalog;
mod delegations;
mod dto;
mod encashments;
mod health;
mod holidays;

pub use accrual::run_worker as run_accrual_worker;

use axum::Router;
use axum::extract::Extension;
use axum::http::StatusCode;
use axum::routing::{get, post};
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::Db;
use hrms_security::{InternalToken, JwtConfig};
use uuid::Uuid;

use dto::{EmployeeInfo, ManagerInfo};

#[derive(Clone)]
pub(super) struct Clients {
    pub(super) employee_url: String,
    pub(super) internal_token: String,
}

pub fn domain_router(db: Db, jwt: JwtConfig, internal_token: String) -> Router {
    let clients = Clients {
        employee_url: std::env::var("EMPLOYEE_URL")
            .unwrap_or_else(|_| "http://employee:8083".into()),
        internal_token: internal_token.clone(),
    };
    let pools = hrms_database::TenantPools::new(db.clone(), 5);
    Router::new()
        .route("/api/v1/leave/openapi.json", get(health::openapi_docs))
        .route("/api/v1/leave/types", get(catalog::list_types))
        .route("/api/v1/leave/balances", get(balances::list_balances))
        .route(
            "/api/v1/leave/balances/adjustments",
            post(balances::adjust_balance),
        )
        .route(
            "/api/v1/leave/encashments",
            get(encashments::list_encashments).post(encashments::create_encashment),
        )
        .route("/api/v1/leave/accrual/run", post(accrual::run_accrual))
        .route("/api/v1/leave/accrual/expire", post(accrual::run_expiry))
        .route("/api/v1/leave/accrual/runs", get(accrual::list_runs))
        .route(
            "/api/v1/leave/holidays",
            get(holidays::list_holidays).post(holidays::create_holiday),
        )
        .route(
            "/api/v1/leave/holidays/{id}",
            axum::routing::delete(holidays::delete_holiday),
        )
        .route(
            "/api/v1/leave/applications",
            post(applications::apply).get(applications::list_applications),
        )
        .route(
            "/api/v1/leave/applications/{id}/decision",
            post(applications::decide),
        )
        .route(
            "/api/v1/leave/applications/{id}/cancel",
            post(applications::cancel),
        )
        .route(
            "/api/v1/leave/applications/{id}",
            get(applications::get_application),
        )
        .route(
            "/api/v1/leave/requests",
            post(applications::apply).get(applications::list_applications),
        )
        .route(
            "/api/v1/leave/requests/{id}",
            get(applications::get_application),
        )
        .route(
            "/api/v1/leave/requests/{id}/decision",
            post(applications::decide),
        )
        .route(
            "/api/v1/leave/requests/{id}/cancel",
            post(applications::cancel),
        )
        .route(
            "/api/v1/leave/delegations",
            get(delegations::list_my_delegations).post(delegations::create_delegation),
        )
        .route(
            "/api/v1/leave/delegations/{id}",
            axum::routing::delete(delegations::delete_delegation),
        )
        .layer(axum::middleware::from_fn(
            hrms_database::tenant_db_middleware,
        ))
        .layer(axum::extract::DefaultBodyLimit::max(2 * 1024 * 1024))
        .layer(axum::middleware::from_fn(hrms_common::request_log))
        .layer(axum::middleware::from_fn(hrms_common::request_timeout))
        .layer(Extension(db))
        .layer(Extension(jwt))
        .layer(Extension(InternalToken(internal_token)))
        .layer(Extension(clients))
        .layer(Extension(pools))
}

async fn resolve_employee(
    clients: &Clients,
    tenant_id: Uuid,
    user_id: Uuid,
) -> ApiResult<EmployeeInfo> {
    let url = format!(
        "{}/internal/employees/by-user/{}?tenant_id={}",
        clients.employee_url, user_id, tenant_id
    );
    let response = reqwest::Client::new()
        .get(url)
        .header("x-internal-token", &clients.internal_token)
        .send()
        .await
        .map_err(|_| ApiError::Internal)?;
    if response.status() == StatusCode::NOT_FOUND {
        return Err(ApiError::Validation(
            "no employee record is linked to your account".into(),
        ));
    }
    if !response.status().is_success() {
        return Err(ApiError::Internal);
    }
    let payload: ApiResponse<EmployeeInfo> =
        response.json().await.map_err(|_| ApiError::Internal)?;
    Ok(payload.data)
}

/// Resolve an employee by employee id (for HR balance adjustments, which
/// address the employee record rather than the caller's login). A missing
/// or cross-tenant employee is indistinguishable: NotFound.
async fn resolve_employee_by_id(
    clients: &Clients,
    tenant_id: Uuid,
    employee_id: Uuid,
) -> ApiResult<EmployeeInfo> {
    let url = format!(
        "{}/internal/employees/{}?tenant_id={}",
        clients.employee_url, employee_id, tenant_id
    );
    let response = reqwest::Client::new()
        .get(url)
        .header("x-internal-token", &clients.internal_token)
        .send()
        .await
        .map_err(|_| ApiError::Internal)?;
    if response.status() == StatusCode::NOT_FOUND {
        return Err(ApiError::NotFound);
    }
    if !response.status().is_success() {
        return Err(ApiError::Internal);
    }
    let payload: ApiResponse<EmployeeInfo> =
        response.json().await.map_err(|_| ApiError::Internal)?;
    Ok(payload.data)
}

async fn resolve_employee_id(clients: &Clients, tenant_id: Uuid, user_id: Uuid) -> Option<Uuid> {
    resolve_employee(clients, tenant_id, user_id)
        .await
        .ok()
        .map(|employee| employee.id)
}

async fn resolve_manager(clients: &Clients, tenant_id: Uuid, employee_id: Uuid) -> Option<Uuid> {
    let url = format!(
        "{}/internal/employees/{}/manager?tenant_id={}",
        clients.employee_url, employee_id, tenant_id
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
    let payload: ApiResponse<ManagerInfo> = response.json().await.ok()?;
    payload.data.manager_user_id
}

async fn resolve_reports(clients: &Clients, tenant_id: Uuid, employee_id: Uuid) -> Vec<Uuid> {
    let url = format!(
        "{}/internal/employees/{}/reports?tenant_id={}",
        clients.employee_url, employee_id, tenant_id
    );
    let Ok(response) = reqwest::Client::new()
        .get(url)
        .header("x-internal-token", &clients.internal_token)
        .send()
        .await
    else {
        return Vec::new();
    };
    if !response.status().is_success() {
        return Vec::new();
    }
    response
        .json::<ApiResponse<Vec<Uuid>>>()
        .await
        .map(|payload| payload.data)
        .unwrap_or_default()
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
