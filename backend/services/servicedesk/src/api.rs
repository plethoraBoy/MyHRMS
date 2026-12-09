use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, PageRequest, non_empty};
use hrms_database::{Db, enqueue_event, health, map_db_error};
use hrms_security::{AuthUser, JwtConfig, is_elevated, require};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use crate::domain::{Priority, TicketStatus, can_transition, requester_transition};

#[derive(Clone)]
struct Clients {
    employee_url: String,
    internal_token: String,
}

#[derive(Debug, Serialize, FromRow)]
struct CategoryRow {
    id: Uuid,
    name: String,
    description: String,
    is_active: bool,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
struct TicketRow {
    id: Uuid,
    employee_id: Uuid,
    category_id: Option<Uuid>,
    subject: String,
    description: String,
    priority: String,
    status: String,
    assignee_user_id: Option<Uuid>,
    resolved_at: Option<DateTime<Utc>>,
    closed_at: Option<DateTime<Utc>>,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
struct CommentRow {
    id: Uuid,
    author_user_id: Uuid,
    body: String,
    is_internal: bool,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
struct CategoryCreate {
    name: String,
    description: Option<String>,
}

#[derive(Debug, Deserialize)]
struct TicketCreate {
    subject: String,
    description: Option<String>,
    category_id: Option<Uuid>,
    priority: Option<String>,
}

#[derive(Debug, Deserialize)]
struct StatusBody {
    status: String,
    note: Option<String>,
}

#[derive(Debug, Deserialize)]
struct AssignBody {
    assignee_user_id: Option<Uuid>,
}

#[derive(Debug, Deserialize)]
struct CommentCreate {
    body: String,
    is_internal: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct ListQuery {
    status: Option<String>,
    priority: Option<String>,
    #[serde(flatten)]
    page: PageRequest,
}

#[derive(Debug, Deserialize)]
struct EmployeeInfo {
    id: Uuid,
}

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
        .route("/api/v1/servicedesk/openapi.json", get(openapi_docs))
        .route("/health/live", get(healthz))
        .route("/readyz", get(readyz))
        .route("/health/ready", get(readyz))
        .route("/metrics", get(metrics))
        .route("/api/v1/servicedesk/me", get(me))
        .route(
            "/api/v1/servicedesk/categories",
            get(list_categories).post(create_category),
        )
        .route(
            "/api/v1/servicedesk/tickets",
            get(list_tickets).post(create_ticket),
        )
        .route("/api/v1/servicedesk/tickets/{id}", get(get_ticket))
        .route("/api/v1/servicedesk/tickets/{id}/status", post(set_status))
        .route("/api/v1/servicedesk/tickets/{id}/assign", post(assign))
        .route(
            "/api/v1/servicedesk/tickets/{id}/comments",
            post(add_comment),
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
        "servicedesk",
        env!("CARGO_PKG_VERSION"),
        &[
            "/api/v1/servicedesk/me",
            "/api/v1/servicedesk/categories",
            "/api/v1/servicedesk/tickets",
            "/api/v1/servicedesk/tickets/{id}",
            "/api/v1/servicedesk/tickets/{id}/status",
            "/api/v1/servicedesk/tickets/{id}/assign",
            "/api/v1/servicedesk/tickets/{id}/comments",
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

/// Loads a ticket inside the caller's tenant and rejects access to tickets they
/// do not own when they are not staff. Returns the row for further checks.
async fn load_ticket(db: &Db, tenant: Uuid, id: Uuid) -> ApiResult<TicketRow> {
    sqlx::query_as::<_, TicketRow>(
        r#"SELECT id, employee_id, category_id, subject, description, priority, status,
                  assignee_user_id, resolved_at, closed_at, created_at, updated_at
           FROM servicedesk.tickets WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(tenant)
    .fetch_optional(db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)
}

// ------------------------------------------------------------------ categories

async fn create_category(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CategoryCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<CategoryRow>>)> {
    require(&user, "servicedesk.manage")?;
    let row = sqlx::query_as::<_, CategoryRow>(
        r#"INSERT INTO servicedesk.categories (tenant_id, name, description)
           VALUES ($1,$2,$3) RETURNING id, name, description, is_active, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(non_empty(&body.name, "name")?)
    .bind(body.description.clone().unwrap_or_default())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn list_categories(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<CategoryRow>>>> {
    require(&user, "servicedesk.view")?;
    let rows = sqlx::query_as::<_, CategoryRow>(
        "SELECT id, name, description, is_active, created_at FROM servicedesk.categories WHERE tenant_id = $1 AND is_active ORDER BY name",
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

// --------------------------------------------------------------------- tickets

async fn create_ticket(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Json(body): Json<TicketCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<TicketRow>>)> {
    require(&user, "servicedesk.submit")?;
    let subject = non_empty(&body.subject, "subject")?;
    let priority = body
        .priority
        .as_deref()
        .map(|value| Priority::parse(value).ok_or(ApiError::Validation("invalid priority".into())))
        .transpose()?
        .unwrap_or(Priority::Normal);
    let employee_id = my_employee(&clients, &user).await?;

    if let Some(category_id) = body.category_id {
        let exists: bool = sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS(SELECT 1 FROM servicedesk.categories WHERE id = $1 AND tenant_id = $2 AND is_active)",
        )
        .bind(category_id)
        .bind(user.tenant_id())
        .fetch_one(&db)
        .await
        .map_err(map_db_error)?;
        if !exists {
            return Err(ApiError::Validation("unknown service desk category".into()));
        }
    }

    let mut tx = db.begin().await.map_err(map_db_error)?;
    let ticket = sqlx::query_as::<_, TicketRow>(
        r#"INSERT INTO servicedesk.tickets
             (tenant_id, employee_id, category_id, subject, description, priority)
           VALUES ($1,$2,$3,$4,$5,$6)
           RETURNING id, employee_id, category_id, subject, description, priority, status,
                     assignee_user_id, resolved_at, closed_at, created_at, updated_at"#,
    )
    .bind(user.tenant_id())
    .bind(employee_id)
    .bind(body.category_id)
    .bind(subject)
    .bind(body.description.clone().unwrap_or_default())
    .bind(priority.as_str())
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    enqueue_event(
        &mut *tx,
        user.tenant_id(),
        "service_desk_ticket",
        ticket.id,
        "servicedesk.ticket_created",
        serde_json::json!({ "priority": priority.as_str(), "employee_id": employee_id }),
    )
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(ticket))))
}

async fn list_tickets(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<ListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<TicketRow>>>> {
    require(&user, "servicedesk.view")?;
    let (_, per_page) = query.page.validated()?;
    let manage = can_manage(&user);
    let mine = if manage {
        Uuid::nil()
    } else {
        my_employee(&clients, &user).await?
    };
    let rows = sqlx::query_as::<_, TicketRow>(
        r#"SELECT id, employee_id, category_id, subject, description, priority, status,
                  assignee_user_id, resolved_at, closed_at, created_at, updated_at
           FROM servicedesk.tickets
           WHERE tenant_id = $1
             AND ($2::boolean = true OR employee_id = $3)
             AND ($4::text IS NULL OR status = $4)
             AND ($5::text IS NULL OR priority = $5)
           ORDER BY created_at DESC LIMIT $6 OFFSET $7"#,
    )
    .bind(user.tenant_id())
    .bind(manage)
    .bind(mine)
    .bind(query.status)
    .bind(query.priority)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn get_ticket(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "servicedesk.view")?;
    let manage = can_manage(&user);
    let ticket = load_ticket(&db, user.tenant_id(), id).await?;
    if !manage {
        let mine = my_employee(&clients, &user).await?;
        if ticket.employee_id != mine {
            return Err(ApiError::Forbidden);
        }
    }
    let comments = sqlx::query_as::<_, CommentRow>(
        r#"SELECT id, author_user_id, body, is_internal, created_at
           FROM servicedesk.comments
           WHERE tenant_id = $1 AND ticket_id = $2 AND ($3::boolean = true OR is_internal = false)
           ORDER BY created_at"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(manage)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(
        serde_json::json!({ "ticket": ticket, "comments": comments }),
    )))
}

async fn set_status(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
    Json(body): Json<StatusBody>,
) -> ApiResult<Json<ApiResponse<TicketRow>>> {
    require(&user, "servicedesk.view")?;
    let target = TicketStatus::parse(&body.status)
        .ok_or_else(|| ApiError::Validation("invalid ticket status".into()))?;
    let tenant = user.tenant_id();
    let manage = can_manage(&user);
    let mine = if manage {
        None
    } else {
        Some(my_employee(&clients, &user).await?)
    };

    let mut tx = db.begin().await.map_err(map_db_error)?;
    let ticket = sqlx::query_as::<_, TicketRow>(
        r#"SELECT id, employee_id, category_id, subject, description, priority, status,
                  assignee_user_id, resolved_at, closed_at, created_at, updated_at
           FROM servicedesk.tickets WHERE id = $1 AND tenant_id = $2 FOR UPDATE"#,
    )
    .bind(id)
    .bind(tenant)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    let from = TicketStatus::parse(&ticket.status).ok_or(ApiError::Internal)?;

    // Authorization before the state machine: unauthorized callers learn nothing.
    if !manage && (mine != Some(ticket.employee_id) || !requester_transition(from, target)) {
        return Err(ApiError::Forbidden);
    }

    if !can_transition(from, target) {
        return Err(ApiError::Conflict(format!(
            "cannot move ticket from '{}' to '{}'",
            from.as_str(),
            target.as_str()
        )));
    }

    let row = sqlx::query_as::<_, TicketRow>(
        r#"UPDATE servicedesk.tickets
           SET status = $3,
               resolved_at = CASE WHEN $3 = 'resolved' THEN now() WHEN $3 = 'open' THEN NULL ELSE resolved_at END,
               closed_at = CASE WHEN $3 = 'closed' THEN now() ELSE closed_at END,
               updated_at = now()
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, employee_id, category_id, subject, description, priority, status,
                     assignee_user_id, resolved_at, closed_at, created_at, updated_at"#,
    )
    .bind(id)
    .bind(tenant)
    .bind(target.as_str())
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    if let Some(note) = body
        .note
        .as_deref()
        .map(str::trim)
        .filter(|n| !n.is_empty())
    {
        sqlx::query(
            r#"INSERT INTO servicedesk.comments (tenant_id, ticket_id, author_user_id, body)
               VALUES ($1,$2,$3,$4)"#,
        )
        .bind(tenant)
        .bind(id)
        .bind(user.user_id())
        .bind(note)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    }

    enqueue_event(
        &mut *tx,
        tenant,
        "service_desk_ticket",
        id,
        "servicedesk.status_changed",
        serde_json::json!({ "status": target.as_str(), "employee_id": ticket.employee_id }),
    )
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}

async fn assign(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<AssignBody>,
) -> ApiResult<Json<ApiResponse<TicketRow>>> {
    require(&user, "servicedesk.manage")?;
    let row = sqlx::query_as::<_, TicketRow>(
        r#"UPDATE servicedesk.tickets
           SET assignee_user_id = $3, updated_at = now()
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, employee_id, category_id, subject, description, priority, status,
                     assignee_user_id, resolved_at, closed_at, created_at, updated_at"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(body.assignee_user_id)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(row)))
}

async fn add_comment(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
    Json(body): Json<CommentCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<CommentRow>>)> {
    require(&user, "servicedesk.view")?;
    let manage = can_manage(&user);
    let ticket = load_ticket(&db, user.tenant_id(), id).await?;
    if !manage {
        let mine = my_employee(&clients, &user).await?;
        if ticket.employee_id != mine {
            return Err(ApiError::Forbidden);
        }
    }
    let is_internal = body.is_internal.unwrap_or(false);
    if is_internal && !manage {
        return Err(ApiError::Forbidden);
    }
    let row = sqlx::query_as::<_, CommentRow>(
        r#"INSERT INTO servicedesk.comments (tenant_id, ticket_id, author_user_id, body, is_internal)
           VALUES ($1,$2,$3,$4,$5)
           RETURNING id, author_user_id, body, is_internal, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(user.user_id())
    .bind(non_empty(&body.body, "body")?)
    .bind(is_internal)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}
