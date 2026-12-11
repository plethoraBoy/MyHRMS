use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, enqueue_event, map_db_error};
use hrms_security::{AuthUser, require};
use uuid::Uuid;

use super::dto::{
    AssignBody, CommentCreate, CommentRow, ListQuery, StatusBody, TicketCreate, TicketRow,
};
use super::{Clients, can_manage, my_employee};
use crate::domain::{Priority, TicketStatus, can_transition, requester_transition};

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

pub(super) async fn create_ticket(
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

pub(super) async fn list_tickets(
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

pub(super) async fn get_ticket(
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

pub(super) async fn set_status(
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

pub(super) async fn assign(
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

pub(super) async fn add_comment(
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
