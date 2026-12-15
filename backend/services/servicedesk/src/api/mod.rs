mod categories;
mod dto;
mod health;
mod posh;
mod tickets;

use axum::extract::Extension;
use axum::routing::{get, post};
use axum::{Json, Router};
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::Db;
use hrms_security::{AuthUser, JwtConfig, is_elevated, require};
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
        .route(
            "/api/v1/servicedesk/openapi.json",
            get(health::openapi_docs),
        )



        .route("/api/v1/servicedesk/me", get(me))
        .route(
            "/api/v1/servicedesk/categories",
            get(categories::list_categories).post(categories::create_category),
        )
        .route(
            "/api/v1/servicedesk/tickets",
            get(tickets::list_tickets).post(tickets::create_ticket),
        )
        .route("/api/v1/servicedesk/tickets/{id}", get(tickets::get_ticket))
        .route(
            "/api/v1/servicedesk/tickets/{id}/status",
            post(tickets::set_status),
        )
        .route(
            "/api/v1/servicedesk/tickets/{id}/assign",
            post(tickets::assign),
        )
        .route(
            "/api/v1/servicedesk/tickets/{id}/comments",
            post(tickets::add_comment),
        )
        .route(
            "/api/v1/servicedesk/posh-cases",
            get(posh::list_cases).post(posh::create_case),
        )
        .route(
            "/api/v1/servicedesk/posh-cases/{id}/status",
            post(posh::set_case_status),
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

/// HR staff (or anyone granted `servicedesk.manage`) see and act on every ticket.
fn can_manage(user: &AuthUser) -> bool {
    user.has("servicedesk.manage") || is_elevated(&user.0.roles)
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

async fn my_employee(clients: &Clients, user: &AuthUser) -> ApiResult<Uuid> {
    resolve_employee_id(clients, user.tenant_id(), user.user_id())
        .await
        .ok_or_else(|| ApiError::Validation("no employee record is linked to your account".into()))
}

async fn me(
    user: AuthUser,
    Extension(clients): Extension<Clients>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "servicedesk.view")?;
    let employee_id = resolve_employee_id(&clients, user.tenant_id(), user.user_id()).await;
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
