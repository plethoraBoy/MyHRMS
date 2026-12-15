mod categories;
mod claims;
mod dto;
mod health;
mod travel;

use axum::extract::Extension;
use axum::routing::{get, post};
use axum::{Json, Router};
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::Db;
use hrms_security::{AuthUser, JwtConfig, is_elevated, require};
use serde::Deserialize;
use uuid::Uuid;

use dto::EmployeeInfo;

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

pub fn router_with_employee_url(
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
        .route("/api/v1/expenses/openapi.json", get(health::openapi_docs))



        .route("/api/v1/expenses/me", get(me))
        .route(
            "/api/v1/expenses/categories",
            get(categories::list_categories).post(categories::create_category),
        )
        .route(
            "/api/v1/expenses/claims",
            get(claims::list_claims).post(claims::create_claim),
        )
        .route("/api/v1/expenses/claims/{id}", get(claims::get_claim))
        .route(
            "/api/v1/expenses/claims/{id}/status",
            post(claims::set_status),
        )
        .route(
            "/api/v1/expenses/travel",
            get(travel::list_travel).post(travel::create_travel),
        )
        .route(
            "/api/v1/expenses/travel/{id}/status",
            post(travel::set_travel_status),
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

async fn resolve_employee_id(clients: &Clients, tenant: Uuid, user_id: Uuid) -> Option<Uuid> {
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

async fn resolve_reports(clients: &Clients, tenant: Uuid, employee_id: Uuid) -> Vec<Uuid> {
    let url = format!(
        "{}/internal/employees/{}/reports?tenant_id={}",
        clients.employee_url, employee_id, tenant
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
        .map(|p| p.data)
        .unwrap_or_default()
}

async fn resolve_manager(clients: &Clients, tenant: Uuid, employee_id: Uuid) -> Option<Uuid> {
    #[derive(Deserialize)]
    struct ManagerInfo {
        manager_user_id: Option<Uuid>,
    }
    let url = format!(
        "{}/internal/employees/{}/manager?tenant_id={}",
        clients.employee_url, employee_id, tenant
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
        .json::<ApiResponse<ManagerInfo>>()
        .await
        .ok()?
        .data
        .manager_user_id
}

async fn scope(clients: &Clients, user: &AuthUser) -> ApiResult<Option<Vec<Uuid>>> {
    if is_elevated(&user.0.roles) {
        return Ok(None);
    }
    let mine = resolve_employee_id(clients, user.tenant_id(), user.user_id())
        .await
        .ok_or(ApiError::Forbidden)?;
    let mut ids = resolve_reports(clients, user.tenant_id(), mine).await;
    ids.push(mine);
    Ok(Some(ids))
}

async fn me(
    user: AuthUser,
    Extension(clients): Extension<Clients>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "expense.view")?;
    let employee_id = resolve_employee_id(&clients, user.tenant_id(), user.user_id())
        .await
        .ok_or_else(|| {
            ApiError::Validation("no employee record is linked to your account".into())
        })?;
    Ok(Json(ApiResponse::new(
        serde_json::json!({ "employee_id": employee_id }),
    )))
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
