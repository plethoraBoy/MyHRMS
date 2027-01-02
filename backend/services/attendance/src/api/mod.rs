mod corrections;
mod dto;
mod health;
mod policy;
mod records;
mod shifts;

use axum::Router;
use axum::extract::Extension;
use axum::routing::{get, patch, post};
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::Db;
use hrms_security::{AuthUser, InternalToken, JwtConfig, is_elevated};
use uuid::Uuid;

use dto::{EmployeeInfo, ManagerInfo};

#[derive(Clone)]
pub(super) struct Clients {
    pub(super) employee_url: String,
    pub(super) internal_token: String,
}

pub fn domain_router(db: Db, jwt: JwtConfig, internal_token: String) -> Router {
    let employee_url =
        std::env::var("EMPLOYEE_URL").unwrap_or_else(|_| "http://employee:8083".into());
    router_with_employee_url(db, jwt, internal_token, employee_url)
}

/// Same router with the employee-service location injected, so tests can point
/// it at a contract stub instead of reading process env.
pub fn router_with_employee_url(
    db: Db,
    jwt: JwtConfig,
    internal_token: String,
    employee_url: String,
) -> Router {
    let clients = Clients {
        employee_url,
        internal_token: internal_token.clone(),
    };
    let pools = hrms_database::TenantPools::new(db.clone(), 5);
    Router::new()
        .route("/api/v1/attendance/openapi.json", get(health::openapi_docs))
        .route("/api/v1/attendance/today", get(records::today))
        .route("/api/v1/attendance/check-in", post(records::check_in))
        .route("/api/v1/attendance/check-out", post(records::check_out))
        .route("/api/v1/attendance/summary", get(records::summary))
        .route(
            "/api/v1/attendance/import",
            post(records::import_attendance),
        )
        .route(
            "/api/v1/attendance/policy",
            get(policy::get_policy).put(policy::update_policy),
        )
        .route(
            "/api/v1/attendance/shifts",
            get(shifts::list_shifts).post(shifts::create_shift),
        )
        .route(
            "/api/v1/attendance/shifts/assignments",
            get(shifts::list_assignments).post(shifts::assign_shift),
        )
        .route(
            "/api/v1/attendance/shifts/{id}",
            patch(shifts::update_shift).delete(shifts::deactivate_shift),
        )
        .route(
            "/api/v1/attendance/corrections",
            get(corrections::list_corrections),
        )
        .route(
            "/api/v1/attendance/corrections/{id}/decision",
            post(corrections::decide_correction),
        )
        .route(
            "/api/v1/attendance/{id}/corrections",
            post(corrections::create_correction_for),
        )
        .route("/api/v1/attendance", get(records::list_records))
        .route("/api/v1/attendance/{id}", get(records::get_record))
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
    if response.status() == axum::http::StatusCode::NOT_FOUND {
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
    if response.status() == axum::http::StatusCode::NOT_FOUND {
        return Err(ApiError::NotFound);
    }
    if !response.status().is_success() {
        return Err(ApiError::Internal);
    }
    let payload: ApiResponse<EmployeeInfo> =
        response.json().await.map_err(|_| ApiError::Internal)?;
    Ok(payload.data)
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

/// Employee ids the caller may read: whole tenant for HR/admin, otherwise self + direct reports.
async fn scope(clients: &Clients, user: &AuthUser) -> ApiResult<(bool, Vec<Uuid>)> {
    let tenant = user.tenant_id();
    if is_elevated(&user.0.roles) {
        return Ok((true, Vec::new()));
    }
    let mine = resolve_employee(clients, tenant, user.user_id()).await?.id;
    let mut ids = resolve_reports(clients, tenant, mine).await;
    ids.push(mine);
    Ok((false, ids))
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
