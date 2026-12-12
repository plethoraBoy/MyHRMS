use axum::Json;
use axum::extract::Extension;
use chrono::{DateTime, Utc};
use hrms_common::{ApiResponse, ApiResult};
use hrms_database::{Db, map_db_error};
use hrms_security::AuthUser;
use uuid::Uuid;

use super::dto::AuditQuery;

pub(super) async fn audit(
    user: AuthUser,
    Extension(db): Extension<Db>,
    axum::extract::Query(query): axum::extract::Query<AuditQuery>,
) -> ApiResult<Json<ApiResponse<Vec<(Uuid, String, String, DateTime<Utc>)>>>> {
    hrms_security::require(&user, "audit.view")?;
    let (page, per_page) = query.page.validated()?;
    let total: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM shared.audit_logs
           WHERE tenant_id = $1
             AND ($2::uuid IS NULL OR actor_id = $2)
             AND ($3::text IS NULL OR action ILIKE '%' || $3 || '%')
             AND ($4::text IS NULL OR entity_type = $4)
             AND ($5::timestamptz IS NULL OR created_at >= $5)
             AND ($6::timestamptz IS NULL OR created_at <= $6)"#,
    )
    .bind(user.tenant_id())
    .bind(query.actor_id)
    .bind(&query.action)
    .bind(&query.entity_type)
    .bind(query.from)
    .bind(query.to)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    let rows: Vec<(Uuid, String, String, DateTime<Utc>)> = sqlx::query_as(
        r#"SELECT entity_id, action, entity_type, created_at FROM shared.audit_logs
           WHERE tenant_id = $1
             AND ($2::uuid IS NULL OR actor_id = $2)
             AND ($3::text IS NULL OR action ILIKE '%' || $3 || '%')
             AND ($4::text IS NULL OR entity_type = $4)
             AND ($5::timestamptz IS NULL OR created_at >= $5)
             AND ($6::timestamptz IS NULL OR created_at <= $6)
           ORDER BY created_at DESC LIMIT $7 OFFSET $8"#,
    )
    .bind(user.tenant_id())
    .bind(query.actor_id)
    .bind(&query.action)
    .bind(&query.entity_type)
    .bind(query.from)
    .bind(query.to)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse {
        data: rows,
        meta: Some(serde_json::json!({ "total": total, "page": page, "per_page": per_page })),
    }))
}
