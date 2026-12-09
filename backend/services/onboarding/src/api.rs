use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, NaiveDate, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, PageRequest, non_empty};
use hrms_database::{Db, enqueue_event, health, map_db_error};
use hrms_security::{AuthUser, JwtConfig, is_elevated, require};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use crate::domain::{
    CaseStatus, TaskStatus, can_complete_case, can_transition_case, can_transition_task,
};

#[derive(Clone)]
struct Clients {
    employee_url: String,
    internal_token: String,
}

#[derive(Debug, Serialize, FromRow)]
struct TemplateRow {
    id: Uuid,
    kind: String,
    name: String,
    is_active: bool,
    created_at: DateTime<Utc>,
    task_count: i64,
}

#[derive(Debug, Serialize, FromRow)]
struct CaseRow {
    id: Uuid,
    employee_id: Uuid,
    template_id: Option<Uuid>,
    kind: String,
    status: String,
    start_date: NaiveDate,
    completed_at: Option<DateTime<Utc>>,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
    total_tasks: i64,
    done_tasks: i64,
}

#[derive(Debug, Serialize, FromRow)]
struct TaskRow {
    id: Uuid,
    case_id: Uuid,
    title: String,
    description: String,
    due_date: Option<NaiveDate>,
    assignee_user_id: Option<Uuid>,
    status: String,
    is_required: bool,
    position: i32,
    completed_at: Option<DateTime<Utc>>,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
struct CaseDetail {
    case: CaseRow,
    tasks: Vec<TaskRow>,
}

#[derive(Debug, Deserialize)]
struct TemplateTaskCreate {
    title: String,
    description: Option<String>,
    offset_days: Option<i32>,
    is_required: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct TemplateCreate {
    kind: String,
    name: String,
    #[serde(default)]
    tasks: Vec<TemplateTaskCreate>,
}

#[derive(Debug, Deserialize)]
struct CaseCreate {
    employee_id: Uuid,
    template_id: Uuid,
    start_date: NaiveDate,
}

#[derive(Debug, Deserialize)]
struct StatusBody {
    status: String,
}

#[derive(Debug, Deserialize)]
struct ListQuery {
    kind: Option<String>,
    status: Option<String>,
    #[serde(flatten)]
    page: PageRequest,
}

#[derive(Debug, Deserialize)]
struct EmployeeInfo {
    id: Uuid,
}

const CASE_SELECT: &str = r#"
    SELECT c.id, c.employee_id, c.template_id, c.kind, c.status, c.start_date,
           c.completed_at, c.created_at, c.updated_at,
           coalesce(t.total, 0) AS total_tasks,
           coalesce(t.done, 0) AS done_tasks
    FROM onboarding.cases c
    LEFT JOIN LATERAL (
        SELECT count(*) AS total,
               count(*) FILTER (WHERE status IN ('done', 'skipped')) AS done
        FROM onboarding.tasks
        WHERE case_id = c.id
    ) t ON true
"#;

pub fn router(db: Db, jwt: JwtConfig, internal_token: String) -> Router {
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
    Router::new()
        .route("/healthz", get(healthz))
        .route("/api/v1/onboarding/openapi.json", get(openapi_docs))
        .route("/health/live", get(healthz))
        .route("/readyz", get(readyz))
        .route("/health/ready", get(readyz))
        .route("/metrics", get(metrics))
        .route("/api/v1/onboarding/me", get(me))
        .route(
            "/api/v1/onboarding/templates",
            get(list_templates).post(create_template),
        )
        .route(
            "/api/v1/onboarding/cases",
            get(list_cases).post(create_case),
        )
        .route("/api/v1/onboarding/cases/{id}", get(get_case))
        .route(
            "/api/v1/onboarding/cases/{id}/status",
            post(set_case_status),
        )
        .route(
            "/api/v1/onboarding/tasks/{id}/status",
            post(set_task_status),
        )
        .layer(axum::middleware::from_fn(
            hrms_database::tenant_db_middleware,
        ))
        .layer(Extension(db))
        .layer(Extension(jwt))
        .layer(Extension(clients))
}

/// Prometheus-style pool/database metrics for observability dashboards.
async fn metrics(Extension(db): Extension<Db>) -> String {
    let size = db.size();
    let idle = db.num_idle();
    format!(
        "# TYPE hrms_db_pool_connections gauge\\nhrms_db_pool_connections {size}\\n# TYPE hrms_db_pool_idle gauge\\nhrms_db_pool_idle {idle}\\n"
    )
}

async fn openapi_docs() -> Json<serde_json::Value> {
    crate::openapi::handle(crate::openapi::spec(
        "onboarding",
        env!("CARGO_PKG_VERSION"),
        &[
            "/api/v1/onboarding/me",
            "/api/v1/onboarding/templates",
            "/api/v1/onboarding/cases",
            "/api/v1/onboarding/cases/{id}",
            "/api/v1/onboarding/cases/{id}/status",
            "/api/v1/onboarding/tasks/{id}/status",
        ],
    ))
    .await
}
async fn healthz(Extension(db): Extension<Db>) -> StatusCode {
    if health(&db).await {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    }
}
async fn readyz(Extension(db): Extension<Db>) -> StatusCode {
    if health(&db).await {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    }
}

fn can_manage(user: &AuthUser) -> bool {
    user.has("onboarding.manage") || is_elevated(&user.0.roles)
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
        .map(|payload| payload.data.id)
}

async fn my_employee(clients: &Clients, user: &AuthUser) -> ApiResult<Uuid> {
    resolve_employee_id(clients, user.tenant_id(), user.user_id())
        .await
        .ok_or_else(|| ApiError::Validation("no employee record is linked to your account".into()))
}

/// Cross-service validation: the employee service owns employee records.
async fn ensure_employee_exists(
    clients: &Clients,
    tenant: Uuid,
    employee_id: Uuid,
) -> ApiResult<()> {
    let url = format!(
        "{}/internal/employees/{}?tenant_id={}",
        clients.employee_url, employee_id, tenant
    );
    let response = reqwest::Client::new()
        .get(url)
        .header("x-internal-token", &clients.internal_token)
        .send()
        .await
        .map_err(|_| ApiError::Internal)?;
    if response.status().is_success() {
        Ok(())
    } else {
        Err(ApiError::Validation("unknown employee".into()))
    }
}

async fn me(
    user: AuthUser,
    Extension(clients): Extension<Clients>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "onboarding.view")?;
    let employee_id = resolve_employee_id(&clients, user.tenant_id(), user.user_id()).await;
    Ok(Json(ApiResponse::new(
        serde_json::json!({ "employee_id": employee_id }),
    )))
}

// ------------------------------------------------------------------- templates

async fn list_templates(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<TemplateRow>>>> {
    require(&user, "onboarding.view")?;
    let rows = sqlx::query_as::<_, TemplateRow>(
        r#"SELECT t.id, t.kind, t.name, t.is_active, t.created_at,
                  (SELECT count(*) FROM onboarding.template_tasks tt
                   WHERE tt.template_id = t.id) AS task_count
           FROM onboarding.templates t
           WHERE t.tenant_id = $1 AND t.is_active
           ORDER BY t.kind, t.name"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn load_template(db: &Db, tenant: Uuid, id: Uuid) -> ApiResult<TemplateRow> {
    sqlx::query_as::<_, TemplateRow>(
        r#"SELECT t.id, t.kind, t.name, t.is_active, t.created_at,
                  (SELECT count(*) FROM onboarding.template_tasks tt
                   WHERE tt.template_id = t.id) AS task_count
           FROM onboarding.templates t
           WHERE t.id = $1 AND t.tenant_id = $2"#,
    )
    .bind(id)
    .bind(tenant)
    .fetch_optional(db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)
}

async fn create_template(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<TemplateCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<TemplateRow>>)> {
    require(&user, "onboarding.manage")?;
    if !matches!(body.kind.as_str(), "onboarding" | "offboarding") {
        return Err(ApiError::Validation(
            "kind must be onboarding or offboarding".into(),
        ));
    }
    let name = non_empty(&body.name, "name")?;
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let id: Uuid = sqlx::query_scalar(
        r#"INSERT INTO onboarding.templates (tenant_id, kind, name)
           VALUES ($1, $2, $3) RETURNING id"#,
    )
    .bind(user.tenant_id())
    .bind(&body.kind)
    .bind(name)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    for (position, task) in body.tasks.iter().enumerate() {
        sqlx::query(
            r#"INSERT INTO onboarding.template_tasks
                 (tenant_id, template_id, title, description, offset_days, position, is_required)
               VALUES ($1, $2, $3, $4, $5, $6, $7)"#,
        )
        .bind(user.tenant_id())
        .bind(id)
        .bind(non_empty(&task.title, "task title")?)
        .bind(task.description.clone().unwrap_or_default())
        .bind(task.offset_days.unwrap_or(0))
        .bind(position as i32)
        .bind(task.is_required.unwrap_or(true))
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    }
    tx.commit().await.map_err(map_db_error)?;
    let row = load_template(&db, user.tenant_id(), id).await?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

// ----------------------------------------------------------------------- cases

async fn list_cases(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<ListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<CaseRow>>>> {
    require(&user, "onboarding.view")?;
    let (_, per_page) = query.page.validated()?;
    let manage = can_manage(&user);
    let mine = if manage {
        Uuid::nil()
    } else {
        my_employee(&clients, &user).await?
    };
    let sql = format!(
        "{CASE_SELECT} WHERE c.tenant_id = $1
           AND ($2::boolean = true OR c.employee_id = $3)
           AND ($4::text IS NULL OR c.status = $4)
           AND ($5::text IS NULL OR c.kind = $5)
         ORDER BY c.start_date DESC, c.created_at DESC
         LIMIT $6 OFFSET $7"
    );
    // Only static SQL is assembled above; every value stays a bind parameter.
    let rows = sqlx::query_as::<_, CaseRow>(sqlx::AssertSqlSafe(sql))
        .bind(user.tenant_id())
        .bind(manage)
        .bind(mine)
        .bind(query.status)
        .bind(query.kind)
        .bind(per_page)
        .bind(query.page.offset())
        .fetch_all(&db)
        .await
        .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn load_case(db: &Db, tenant: Uuid, id: Uuid) -> ApiResult<CaseRow> {
    let sql = format!("{CASE_SELECT} WHERE c.id = $1 AND c.tenant_id = $2");
    sqlx::query_as::<_, CaseRow>(sqlx::AssertSqlSafe(sql))
        .bind(id)
        .bind(tenant)
        .fetch_optional(db)
        .await
        .map_err(map_db_error)?
        .ok_or(ApiError::NotFound)
}

async fn load_tasks(db: &Db, tenant: Uuid, case_id: Uuid) -> ApiResult<Vec<TaskRow>> {
    sqlx::query_as::<_, TaskRow>(
        r#"SELECT id, case_id, title, description, due_date, assignee_user_id,
                  status, is_required, position, completed_at, created_at
           FROM onboarding.tasks
           WHERE tenant_id = $1 AND case_id = $2
           ORDER BY position, created_at"#,
    )
    .bind(tenant)
    .bind(case_id)
    .fetch_all(db)
    .await
    .map_err(map_db_error)
}

async fn get_case(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<CaseDetail>>> {
    require(&user, "onboarding.view")?;
    let case = load_case(&db, user.tenant_id(), id).await?;
    if !can_manage(&user) {
        let mine = my_employee(&clients, &user).await?;
        if case.employee_id != mine {
            return Err(ApiError::Forbidden);
        }
    }
    let tasks = load_tasks(&db, user.tenant_id(), id).await?;
    Ok(Json(ApiResponse::new(CaseDetail { case, tasks })))
}

async fn create_case(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Json(body): Json<CaseCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<CaseDetail>>)> {
    require(&user, "onboarding.manage")?;
    ensure_employee_exists(&clients, user.tenant_id(), body.employee_id).await?;
    let template = load_template(&db, user.tenant_id(), body.template_id).await?;
    if !template.is_active {
        return Err(ApiError::Validation("template is inactive".into()));
    }

    let mut tx = db.begin().await.map_err(map_db_error)?;
    let case_id: Uuid = sqlx::query_scalar(
        r#"INSERT INTO onboarding.cases
             (tenant_id, employee_id, template_id, kind, start_date)
           VALUES ($1, $2, $3, $4, $5) RETURNING id"#,
    )
    .bind(user.tenant_id())
    .bind(body.employee_id)
    .bind(body.template_id)
    .bind(&template.kind)
    .bind(body.start_date)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    sqlx::query(
        r#"INSERT INTO onboarding.tasks
             (tenant_id, case_id, title, description, due_date, is_required, position)
           SELECT $1, $2, title, description, $3::date + offset_days, is_required, position
           FROM onboarding.template_tasks
           WHERE template_id = $4 AND tenant_id = $1"#,
    )
    .bind(user.tenant_id())
    .bind(case_id)
    .bind(body.start_date)
    .bind(body.template_id)
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;

    enqueue_event(
        &mut *tx,
        user.tenant_id(),
        "onboarding_case",
        case_id,
        "onboarding.case_created",
        serde_json::json!({ "kind": template.kind, "employee_id": body.employee_id }),
    )
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;

    let case = load_case(&db, user.tenant_id(), case_id).await?;
    let tasks = load_tasks(&db, user.tenant_id(), case_id).await?;
    Ok((
        StatusCode::CREATED,
        Json(ApiResponse::new(CaseDetail { case, tasks })),
    ))
}

async fn set_case_status(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<StatusBody>,
) -> ApiResult<Json<ApiResponse<CaseRow>>> {
    require(&user, "onboarding.manage")?;
    let target = CaseStatus::parse(&body.status)
        .ok_or_else(|| ApiError::Validation("invalid case status".into()))?;
    let tenant = user.tenant_id();

    let mut tx = db.begin().await.map_err(map_db_error)?;
    let current: String = sqlx::query_scalar(
        "SELECT status FROM onboarding.cases WHERE id = $1 AND tenant_id = $2 FOR UPDATE",
    )
    .bind(id)
    .bind(tenant)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    let from = CaseStatus::parse(&current).ok_or(ApiError::Internal)?;

    if !can_transition_case(from, target) {
        return Err(ApiError::Conflict(format!(
            "cannot move case from '{}' to '{}'",
            from.as_str(),
            target.as_str()
        )));
    }

    if target == CaseStatus::Completed {
        let tasks: Vec<(bool, String)> = sqlx::query_as(
            "SELECT is_required, status FROM onboarding.tasks WHERE case_id = $1 AND tenant_id = $2",
        )
        .bind(id)
        .bind(tenant)
        .fetch_all(&mut *tx)
        .await
        .map_err(map_db_error)?;
        let closed = tasks.iter().filter_map(|(required, status)| {
            TaskStatus::parse(status).map(|status| (*required, status))
        });
        if !can_complete_case(closed) {
            return Err(ApiError::Conflict("required tasks are still open".into()));
        }
    }

    sqlx::query(
        r#"UPDATE onboarding.cases
           SET status = $3,
               completed_at = CASE WHEN $3 = 'completed' THEN now() ELSE completed_at END,
               updated_at = now()
           WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(tenant)
    .bind(target.as_str())
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;

    enqueue_event(
        &mut *tx,
        tenant,
        "onboarding_case",
        id,
        "onboarding.case_status_changed",
        serde_json::json!({ "status": target.as_str() }),
    )
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(load_case(&db, tenant, id).await?)))
}

async fn set_task_status(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
    Json(body): Json<StatusBody>,
) -> ApiResult<Json<ApiResponse<TaskRow>>> {
    require(&user, "onboarding.view")?;
    let target = TaskStatus::parse(&body.status)
        .ok_or_else(|| ApiError::Validation("invalid task status".into()))?;
    let tenant = user.tenant_id();

    let mut tx = db.begin().await.map_err(map_db_error)?;
    #[derive(FromRow)]
    struct TaskWithCase {
        case_id: Uuid,
        assignee_user_id: Option<Uuid>,
        status: String,
        employee_id: Uuid,
    }
    let task = sqlx::query_as::<_, TaskWithCase>(
        r#"SELECT t.case_id, t.assignee_user_id, t.status, c.employee_id
           FROM onboarding.tasks t
           JOIN onboarding.cases c ON c.id = t.case_id
           WHERE t.id = $1 AND t.tenant_id = $2
           FOR UPDATE OF t, c"#,
    )
    .bind(id)
    .bind(tenant)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;

    // Authorization before the state machine: unauthorized callers learn nothing.
    if !can_manage(&user) && task.assignee_user_id != Some(user.user_id()) {
        let mine = my_employee(&clients, &user).await?;
        if task.employee_id != mine {
            return Err(ApiError::Forbidden);
        }
    }

    let from = TaskStatus::parse(&task.status).ok_or(ApiError::Internal)?;
    if !can_transition_task(from, target) {
        return Err(ApiError::Conflict(format!(
            "cannot move task from '{}' to '{}'",
            from.as_str(),
            target.as_str()
        )));
    }

    let row = sqlx::query_as::<_, TaskRow>(
        r#"UPDATE onboarding.tasks
           SET status = $3,
               completed_at = CASE WHEN $3 IN ('done', 'skipped') THEN now() ELSE NULL END
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, case_id, title, description, due_date, assignee_user_id,
                     status, is_required, position, completed_at, created_at"#,
    )
    .bind(id)
    .bind(tenant)
    .bind(target.as_str())
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    // Any work moves a pending case into progress.
    sqlx::query(
        "UPDATE onboarding.cases SET status = 'in_progress', updated_at = now()
         WHERE id = $1 AND tenant_id = $2 AND status = 'pending'",
    )
    .bind(task.case_id)
    .bind(tenant)
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;

    let open_required: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM onboarding.tasks
         WHERE case_id = $1 AND tenant_id = $2 AND is_required
           AND status NOT IN ('done', 'skipped')",
    )
    .bind(task.case_id)
    .bind(tenant)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    if open_required == 0 {
        let completed = sqlx::query(
            "UPDATE onboarding.cases
             SET status = 'completed', completed_at = now(), updated_at = now()
             WHERE id = $1 AND tenant_id = $2 AND status IN ('pending', 'in_progress')",
        )
        .bind(task.case_id)
        .bind(tenant)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
        if completed.rows_affected() > 0 {
            enqueue_event(
                &mut *tx,
                tenant,
                "onboarding_case",
                task.case_id,
                "onboarding.case_completed",
                serde_json::json!({ "employee_id": task.employee_id }),
            )
            .await
            .map_err(map_db_error)?;
        }
    }

    enqueue_event(
        &mut *tx,
        tenant,
        "onboarding_task",
        id,
        "onboarding.task_status_changed",
        serde_json::json!({ "status": target.as_str(), "case_id": task.case_id }),
    )
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}
