use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::{Db, map_db_error};
use hrms_security::AuthUser;
use uuid::Uuid;

use super::dto::{ListQuery, Notification};

pub(super) async fn list(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(query): Query<ListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<Notification>>>> {
    let (_, per_page) = query.page.validated()?;
    let rows = sqlx::query_as::<_, Notification>(
        r#"SELECT id, category, title, body, entity_type, entity_id, read_at, created_at
           FROM notify.notifications
           WHERE tenant_id = $1 AND recipient_id = $2
             AND ($3::boolean = false OR read_at IS NULL)
           ORDER BY created_at DESC LIMIT $4 OFFSET $5"#,
    )
    .bind(user.tenant_id())
    .bind(user.user_id())
    .bind(query.unread.unwrap_or(false))
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn unread_count(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<i64>>> {
    let count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM notify.notifications
         WHERE tenant_id = $1 AND recipient_id = $2 AND read_at IS NULL",
    )
    .bind(user.tenant_id())
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(count)))
}

/// Put a dead-lettered event back in the queue so the worker retries it.
pub(super) async fn replay_dead_letter(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    if !user.has("notification.manage") && !user.has("organization.manage") && !user.has("*") {
        return Err(ApiError::Forbidden);
    }
    let mut tx = db.begin().await.map_err(map_db_error)?;
    // Tenant-scoped on both statements: a replay must never reach another
    // tenant's events (dead letters written before the tenant column
    // existed carry NULL and are not replayable here).
    let event_id: Option<Uuid> = sqlx::query_scalar(
        "DELETE FROM notify.dead_letters WHERE id = $1 AND tenant_id = $2 RETURNING event_id",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let event_id = event_id.ok_or(ApiError::NotFound)?;
    sqlx::query(
        "UPDATE shared.outbox_events SET status = 'pending', published_at = NULL WHERE id = $1 AND tenant_id = $2",
    )
    .bind(event_id)
    .bind(user.tenant_id())
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(StatusCode::NO_CONTENT)
}

pub(super) async fn mark_read(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    let updated = sqlx::query(
        r#"UPDATE notify.notifications SET read_at = now()
           WHERE id = $1 AND tenant_id = $2 AND recipient_id = $3 AND read_at IS NULL"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(user.user_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?
    .rows_affected();
    // A notification outside the caller's tenant/recipient scope is not found.
    if updated == 0 {
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM notify.notifications WHERE id = $1 AND tenant_id = $2 AND recipient_id = $3)",
        )
        .bind(id)
        .bind(user.tenant_id())
        .bind(user.user_id())
        .fetch_one(&db)
        .await
        .map_err(map_db_error)?;
        if !exists {
            return Err(ApiError::NotFound);
        }
    }
    Ok(StatusCode::NO_CONTENT)
}

pub(super) async fn mark_all_read(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<StatusCode> {
    sqlx::query(
        "UPDATE notify.notifications SET read_at = now()
         WHERE tenant_id = $1 AND recipient_id = $2 AND read_at IS NULL",
    )
    .bind(user.tenant_id())
    .bind(user.user_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    Ok(StatusCode::NO_CONTENT)
}
