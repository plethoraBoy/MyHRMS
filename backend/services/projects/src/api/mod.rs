mod dto;
mod health;
mod projects;
mod tasks;

use axum::Router;
use axum::extract::Extension;
use axum::routing::{delete, get, patch, post};
use hrms_common::{ApiError, ApiResult};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, JwtConfig};
use uuid::Uuid;

use dto::ProjectRow;

pub fn domain_router(db: Db, jwt: JwtConfig, _internal_token: String) -> Router {
    let pools = hrms_database::TenantPools::new(db.clone(), 5);
    Router::new()
        .route("/api/v1/projects/openapi.json", get(health::openapi_docs))



        .route(
            "/api/v1/projects",
            post(projects::create_project).get(projects::list_projects),
        )
        .route(
            "/api/v1/projects/{id}",
            get(projects::get_project).patch(projects::update_project),
        )
        .route(
            "/api/v1/projects/{id}/members",
            get(projects::list_members).post(projects::add_member),
        )
        .route(
            "/api/v1/projects/{id}/members/{employee_id}",
            delete(projects::remove_member),
        )
        .route(
            "/api/v1/projects/{id}/milestones",
            get(projects::list_milestones).post(projects::create_milestone),
        )
        .route(
            "/api/v1/projects/{id}/milestones/{milestone_id}",
            patch(projects::update_milestone),
        )
        .route(
            "/api/v1/projects/{id}/tasks",
            get(tasks::list_tasks).post(tasks::create_task),
        )
        .route(
            "/api/v1/projects/{id}/tasks/{task_id}",
            patch(tasks::update_task).delete(tasks::delete_task),
        )
        .layer(axum::middleware::from_fn(
            hrms_database::tenant_db_middleware,
        ))
        .layer(axum::extract::DefaultBodyLimit::max(2 * 1024 * 1024))
        .layer(axum::middleware::from_fn(hrms_common::request_log))
        .layer(axum::middleware::from_fn(hrms_common::request_timeout))
        .layer(Extension(db))
        .layer(Extension(jwt))
        .layer(Extension(pools))
}

/// The caller's employee record in the same tenant database, if linked.
pub(super) async fn caller_employee_id(db: &Db, user: &AuthUser) -> ApiResult<Option<Uuid>> {
    sqlx::query_scalar("SELECT id FROM emp.employees WHERE user_id = $1 AND tenant_id = $2")
        .bind(user.user_id())
        .bind(user.tenant_id())
        .fetch_optional(db)
        .await
        .map_err(map_db_error)
}

pub(super) fn can_manage(user: &AuthUser) -> bool {
    user.has("projects.manage")
}

/// Load a project the caller may see: managers see the whole tenant,
/// everyone else only projects they own or belong to. Invisible and
/// missing projects are indistinguishable (404).
async fn load_visible_project(db: &Db, user: &AuthUser, id: Uuid) -> ApiResult<ProjectRow> {
    let manage = can_manage(user);
    let mine: Option<Uuid> = if manage {
        None
    } else {
        caller_employee_id(db, user).await?
    };
    sqlx::query_as::<_, ProjectRow>(
        r#"SELECT p.id, p.code, p.name, p.description, p.status, p.owner_employee_id,
                  p.start_date, p.end_date, p.budget_amount, p.currency,
                  p.created_at, p.updated_at
           FROM proj.projects p
           WHERE p.id = $1 AND p.tenant_id = $2
             AND ($3::boolean = true OR p.owner_employee_id = $4
                  OR EXISTS (SELECT 1 FROM proj.project_members m
                             WHERE m.project_id = p.id AND m.employee_id = $4))"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(manage)
    .bind(mine)
    .fetch_optional(db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)
}

/// Validate an employee reference inside this tenant (same tenant DB).
pub(super) async fn ensure_employee_exists(
    db: &Db,
    tenant: Uuid,
    employee_id: Uuid,
    field: &str,
) -> ApiResult<()> {
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM emp.employees WHERE id = $1 AND tenant_id = $2)",
    )
    .bind(employee_id)
    .bind(tenant)
    .fetch_one(db)
    .await
    .map_err(map_db_error)?;
    if !exists {
        return Err(ApiError::Validation(format!(
            "{field} not found in your tenant"
        )));
    }
    Ok(())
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
