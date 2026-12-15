mod cycles;
mod dto;
mod goals;
mod health;
mod reviews;
mod talent;

use axum::extract::Extension;
use axum::routing::{get, patch, post};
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

/// Same router with the employee-service location injected so tests can use a
/// contract stub instead of process environment.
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
            "/api/v1/performance/openapi.json",
            get(health::openapi_docs),
        )



        .route(
            "/api/v1/performance/cycles",
            get(cycles::list_cycles).post(cycles::create_cycle),
        )
        .route("/api/v1/performance/me", get(me))
        .route(
            "/api/v1/performance/cycles/{id}/status",
            post(cycles::set_cycle_status),
        )
        .route(
            "/api/v1/performance/competencies",
            get(cycles::list_competencies).post(cycles::create_competency),
        )
        .route(
            "/api/v1/performance/goals",
            get(goals::list_goals).post(goals::create_goal),
        )
        .route("/api/v1/performance/goals/{id}", patch(goals::update_goal))
        .route(
            "/api/v1/performance/reviews",
            get(reviews::list_reviews).post(reviews::create_review),
        )
        .route("/api/v1/performance/reviews/{id}", get(reviews::get_review))
        .route(
            "/api/v1/performance/reviews/{id}/self",
            post(reviews::submit_self),
        )
        .route(
            "/api/v1/performance/reviews/{id}/manager",
            post(reviews::submit_manager),
        )
        .route(
            "/api/v1/performance/reviews/{id}/feedback",
            get(reviews::list_feedback).post(reviews::add_feedback),
        )
        .route(
            "/api/v1/performance/reviews/{id}/competencies",
            post(reviews::rate_competency),
        )
        .route(
            "/api/v1/performance/recognitions",
            get(talent::list_recognitions).post(talent::create_recognition),
        )
        .route(
            "/api/v1/performance/engagement/surveys",
            get(talent::list_surveys).post(talent::create_survey),
        )
        .route(
            "/api/v1/performance/engagement/surveys/{id}/status",
            post(talent::set_survey_status),
        )
        .route(
            "/api/v1/performance/engagement/surveys/{id}/responses",
            post(talent::submit_response),
        )
        .route(
            "/api/v1/performance/engagement/surveys/{id}/results",
            get(talent::survey_results),
        )
        .route(
            "/api/v1/performance/skills",
            get(talent::list_skills).post(talent::create_skill),
        )
        .route(
            "/api/v1/performance/succession",
            get(talent::list_succession).post(talent::create_succession),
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
    #[derive(serde::Deserialize)]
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

/// None = whole tenant (elevated), Some = self + direct reports.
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

fn in_scope(scope: &Option<Vec<Uuid>>, employee_id: Uuid) -> bool {
    match scope {
        None => true,
        Some(ids) => ids.contains(&employee_id),
    }
}

async fn me(
    user: AuthUser,
    Extension(clients): Extension<Clients>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "performance.view")?;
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
