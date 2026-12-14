use axum::Json;
use axum::extract::{Extension, Path};
use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, TenantPools, map_db_error};
use hrms_security::{AuthUser, require};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use super::*;

#[derive(Serialize, FromRow)]
pub(super) struct SupportAccessGrantRow {
    id: Uuid,
    tenant_id: Uuid,
    organisation: String,
    granted_to: Uuid,
    scopes: serde_json::Value,
    reason: String,
    expires_at: DateTime<Utc>,
    revoked_at: Option<DateTime<Utc>>,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct SupportAccessGrantBody {
    tenant_id: Uuid,
    #[serde(default)]
    scopes: Vec<String>,
    reason: String,
    expires_in_minutes: i64,
}

pub(super) async fn list_support_access_grants(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<SupportAccessGrantRow>>>> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, SupportAccessGrantRow>(
        r#"SELECT g.id, g.tenant_id, t.name AS organisation, g.granted_to, g.scopes,
                  g.reason, g.expires_at, g.revoked_at, g.created_at
           FROM shared.support_access_grants g
           JOIN org.tenants t ON t.id = g.tenant_id
           ORDER BY g.created_at DESC LIMIT 200"#,
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn create_support_access_grant(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<SupportAccessGrantBody>,
) -> ApiResult<(StatusCode, Json<ApiResponse<SupportAccessGrantRow>>)> {
    require_platform(&user, &db).await?;
    let reason = non_empty(&body.reason, "reason")?.to_owned();
    if !(5..=1440).contains(&body.expires_in_minutes) {
        return Err(ApiError::Validation(
            "expires_in_minutes must be between 5 and 1440".into(),
        ));
    }
    let scopes = if body.scopes.is_empty() {
        vec!["tickets.view".to_string()]
    } else {
        body.scopes.clone()
    };
    let row = sqlx::query_as::<_, SupportAccessGrantRow>(
        r#"INSERT INTO shared.support_access_grants (tenant_id, granted_to, scopes, reason, expires_at)
           VALUES ($1, $2, $3, $4, now() + ($5::int * interval '1 minute'))
           RETURNING id, tenant_id,
                     (SELECT name FROM org.tenants WHERE id = $1) AS organisation,
                     granted_to, scopes, reason, expires_at, revoked_at, created_at"#,
    )
    .bind(body.tenant_id)
    .bind(user.user_id())
    .bind(serde_json::json!(scopes))
    .bind(&reason)
    .bind(body.expires_in_minutes)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    platform_audit(
        &db,
        user.user_id(),
        "platform.support.access_granted",
        body.tenant_id,
        serde_json::json!({ "reason": reason, "scopes": scopes, "expires_in_minutes": body.expires_in_minutes }),
    )
    .await;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn revoke_support_access_grant(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    require_platform(&user, &db).await?;
    let affected = sqlx::query(
        "UPDATE shared.support_access_grants SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL",
    )
    .bind(id)
    .execute(&db)
    .await
    .map_err(map_db_error)?
    .rows_affected();
    if affected == 0 {
        return Err(ApiError::NotFound);
    }
    platform_audit(
        &db,
        user.user_id(),
        "platform.support.access_revoked",
        user.tenant_id(),
        serde_json::json!({ "grant": id }),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Serialize, FromRow)]
pub(super) struct SupportTicketRow {
    id: Uuid,
    tenant_id: Option<Uuid>,
    organisation: Option<String>,
    title: String,
    category: String,
    priority: String,
    status: String,
    assignee: Option<String>,
    sla_due_at: Option<DateTime<Utc>>,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct SupportTicketBody {
    #[serde(default)]
    tenant_id: Option<Uuid>,
    title: String,
    #[serde(default)]
    description: String,
    #[serde(default = "default_category")]
    category: String,
    #[serde(default = "default_priority")]
    priority: String,
    #[serde(default)]
    assignee: Option<String>,
    #[serde(default)]
    sla_due_at: Option<DateTime<Utc>>,
}

pub(super) fn default_category() -> String {
    "general".into()
}

pub(super) fn default_priority() -> String {
    "normal".into()
}

#[derive(Debug, Deserialize)]
pub(super) struct SupportTicketPatch {
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    priority: Option<String>,
    #[serde(default)]
    assignee: Option<String>,
}

#[derive(Serialize, FromRow)]
pub(super) struct SupportCommentRow {
    id: Uuid,
    ticket_id: Uuid,
    author: String,
    body: String,
    internal: bool,
    attachment_url: Option<String>,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct SupportCommentBody {
    body: String,
    #[serde(default)]
    internal: bool,
    #[serde(default)]
    attachment_url: Option<String>,
}

#[derive(Serialize, FromRow)]
pub(super) struct AnnouncementRow {
    id: Uuid,
    kind: String,
    title: String,
    body: String,
    starts_at: Option<DateTime<Utc>>,
    ends_at: Option<DateTime<Utc>>,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct AnnouncementBody {
    title: String,
    #[serde(default)]
    body: String,
    #[serde(default = "default_kind")]
    kind: String,
    #[serde(default)]
    starts_at: Option<DateTime<Utc>>,
    #[serde(default)]
    ends_at: Option<DateTime<Utc>>,
}

pub(super) fn default_kind() -> String {
    "announcement".into()
}

pub(super) const TICKET_SELECT: &str = r#"
    SELECT s.id, s.tenant_id, t.name AS organisation, s.title, s.category,
           s.priority, s.status, s.assignee, s.sla_due_at, s.created_at, s.updated_at
    FROM shared.support_tickets s
    LEFT JOIN org.tenants t ON t.id = s.tenant_id
"#;

pub(super) async fn list_support_tickets(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<SupportTicketRow>>>> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, SupportTicketRow>(sqlx::AssertSqlSafe(format!(
        "{TICKET_SELECT} ORDER BY s.created_at DESC LIMIT 200"
    )))
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn create_support_ticket(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<SupportTicketBody>,
) -> ApiResult<(StatusCode, Json<ApiResponse<SupportTicketRow>>)> {
    require_platform(&user, &db).await?;
    let title = non_empty(&body.title, "title")?.to_owned();
    let priority = body.priority.to_lowercase();
    if !["low", "normal", "high", "urgent"].contains(&priority.as_str()) {
        return Err(ApiError::Validation("invalid priority".into()));
    }
    let id: Uuid = sqlx::query_scalar(
        r#"INSERT INTO shared.support_tickets
           (tenant_id, title, category, priority, assignee, sla_due_at, description, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id"#,
    )
    .bind(body.tenant_id)
    .bind(&title)
    .bind(body.category.trim())
    .bind(&priority)
    .bind(&body.assignee)
    .bind(body.sla_due_at)
    .bind(body.description.trim())
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    platform_audit(
        &db,
        user.user_id(),
        "platform.support.ticket_created",
        body.tenant_id.unwrap_or(user.tenant_id()),
        serde_json::json!({ "ticket": id, "title": title }),
    )
    .await;
    let row = sqlx::query_as::<_, SupportTicketRow>(sqlx::AssertSqlSafe(format!(
        "{TICKET_SELECT} WHERE s.id = $1"
    )))
    .bind(id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn update_support_ticket(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<SupportTicketPatch>,
) -> ApiResult<Json<ApiResponse<SupportTicketRow>>> {
    require_platform(&user, &db).await?;
    if let Some(status) = &body.status
        && !["open", "in_progress", "waiting", "resolved", "closed"]
            .contains(&status.to_lowercase().as_str())
    {
        return Err(ApiError::Validation("invalid status".into()));
    }
    if let Some(priority) = &body.priority
        && !["low", "normal", "high", "urgent"].contains(&priority.to_lowercase().as_str())
    {
        return Err(ApiError::Validation("invalid priority".into()));
    }
    let affected = sqlx::query(
        r#"UPDATE shared.support_tickets
           SET status = COALESCE($2, status),
               priority = COALESCE($3, priority),
               assignee = COALESCE($4, assignee),
               updated_at = now()
           WHERE id = $1"#,
    )
    .bind(id)
    .bind(body.status.as_deref().map(|s| s.to_lowercase()))
    .bind(body.priority.as_deref().map(|s| s.to_lowercase()))
    .bind(&body.assignee)
    .execute(&db)
    .await
    .map_err(map_db_error)?
    .rows_affected();
    if affected == 0 {
        return Err(ApiError::NotFound);
    }
    platform_audit(
        &db,
        user.user_id(),
        "platform.support.ticket_updated",
        user.tenant_id(),
        serde_json::json!({ "ticket": id, "status": body.status }),
    )
    .await;
    let row = sqlx::query_as::<_, SupportTicketRow>(sqlx::AssertSqlSafe(format!(
        "{TICKET_SELECT} WHERE s.id = $1"
    )))
    .bind(id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}

pub(super) async fn list_ticket_comments(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<SupportCommentRow>>>> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, SupportCommentRow>(
        r#"SELECT id, ticket_id, author, body, internal, attachment_url, created_at
           FROM shared.support_ticket_comments
           WHERE ticket_id = $1 ORDER BY created_at"#,
    )
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn add_ticket_comment(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<SupportCommentBody>,
) -> ApiResult<(StatusCode, Json<ApiResponse<SupportCommentRow>>)> {
    require_platform(&user, &db).await?;
    let text = non_empty(&body.body, "body")?.to_owned();
    let author = user
        .0
        .roles
        .first()
        .map(|role| format!("platform ({role})"))
        .unwrap_or_else(|| "platform".into());
    let row = sqlx::query_as::<_, SupportCommentRow>(
        r#"INSERT INTO shared.support_ticket_comments (ticket_id, author, body, internal, attachment_url)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id, ticket_id, author, body, internal, attachment_url, created_at"#,
    )
    .bind(id)
    .bind(&author)
    .bind(&text)
    .bind(body.internal)
    .bind(&body.attachment_url)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_announcements(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<AnnouncementRow>>>> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, AnnouncementRow>(
        r#"SELECT id, kind, title, body, starts_at, ends_at, created_at
           FROM shared.platform_announcements ORDER BY created_at DESC LIMIT 200"#,
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

/// Tenant-facing announcements: currently active platform notices, read from
/// the master database (announcements live there, not in tenant databases).
/// Any authenticated tenant user may read them; the platform console uses
/// the platform-gated endpoints above to manage them.
pub(super) async fn list_tenant_announcements(
    user: AuthUser,
    Extension(pools): Extension<TenantPools>,
) -> ApiResult<Json<ApiResponse<Vec<AnnouncementRow>>>> {
    require(&user, "employee.view")?;
    let rows = sqlx::query_as::<_, AnnouncementRow>(
        r#"SELECT id, kind, title, body, starts_at, ends_at, created_at
           FROM shared.platform_announcements
           WHERE (starts_at IS NULL OR starts_at <= now())
             AND (ends_at IS NULL OR ends_at >= now())
           ORDER BY created_at DESC LIMIT 20"#,
    )
    .fetch_all(pools.master())
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn create_announcement(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<AnnouncementBody>,
) -> ApiResult<(StatusCode, Json<ApiResponse<AnnouncementRow>>)> {
    require_platform(&user, &db).await?;
    let title = non_empty(&body.title, "title")?.to_owned();
    let kind = body.kind.to_lowercase();
    if kind != "announcement" && kind != "maintenance" {
        return Err(ApiError::Validation(
            "kind must be announcement or maintenance".into(),
        ));
    }
    let row = sqlx::query_as::<_, AnnouncementRow>(
        r#"INSERT INTO shared.platform_announcements (kind, title, body, starts_at, ends_at, created_by)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id, kind, title, body, starts_at, ends_at, created_at"#,
    )
    .bind(&kind)
    .bind(&title)
    .bind(body.body.trim())
    .bind(body.starts_at)
    .bind(body.ends_at)
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    platform_audit(
        &db,
        user.user_id(),
        "platform.announcement.created",
        user.tenant_id(),
        serde_json::json!({ "title": title, "kind": kind }),
    )
    .await;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn support_ticket(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<SupportTicketRow>>> {
    require_platform(&user, &db).await?;
    let row = sqlx::query_as::<_, SupportTicketRow>(sqlx::AssertSqlSafe(format!(
        "{TICKET_SELECT} WHERE s.id = $1"
    )))
    .bind(id)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(row)))
}
