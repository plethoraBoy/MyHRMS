use axum::Json;
use axum::extract::{Extension, Path};
use chrono::{DateTime, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Serialize, FromRow)]
pub(super) struct TemplateRow {
    pub id: Uuid,
    pub template_key: String,
    pub title: String,
    pub body: String,
    pub is_active: bool,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct TemplateUpsert {
    pub template_key: String,
    pub title: String,
    pub body: String,
    pub is_active: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub(super) struct PreviewBody {
    pub title: String,
    pub body: String,
    pub variables: Option<serde_json::Value>,
}

/// Renders `{key}` placeholders from primitive payload values. Unknown keys
/// are left visible so misconfiguration is obvious, never silently dropped.
pub(crate) fn render_template(template: &str, variables: &serde_json::Value) -> String {
    let mut out = template.to_string();
    if let Some(map) = variables.as_object() {
        for (key, value) in map {
            let replacement = match value {
                serde_json::Value::String(s) => s.clone(),
                serde_json::Value::Number(n) => n.to_string(),
                serde_json::Value::Bool(b) => b.to_string(),
                _ => continue,
            };
            out = out.replace(&format!("{{{key}}}"), &replacement);
        }
    }
    out
}

pub(super) async fn list_templates(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<TemplateRow>>>> {
    require(&user, "notification.view")?;
    let rows = sqlx::query_as::<_, TemplateRow>(
        r#"SELECT id, template_key, title, body, is_active, updated_at
           FROM notify.templates WHERE tenant_id = $1 ORDER BY template_key"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn upsert_template(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<TemplateUpsert>,
) -> ApiResult<Json<ApiResponse<TemplateRow>>> {
    require(&user, "notification.manage")?;
    let key = non_empty(&body.template_key, "template_key")?;
    let row = sqlx::query_as::<_, TemplateRow>(
        r#"INSERT INTO notify.templates (tenant_id, template_key, title, body, is_active)
           VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (tenant_id, template_key)
           DO UPDATE SET title = EXCLUDED.title, body = EXCLUDED.body,
                         is_active = EXCLUDED.is_active, updated_at = now()
           RETURNING id, template_key, title, body, is_active, updated_at"#,
    )
    .bind(user.tenant_id())
    .bind(key)
    .bind(non_empty(&body.title, "title")?)
    .bind(non_empty(&body.body, "body")?)
    .bind(body.is_active.unwrap_or(true))
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}

pub(super) async fn delete_template(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "notification.manage")?;
    let deleted = sqlx::query("DELETE FROM notify.templates WHERE id = $1 AND tenant_id = $2")
        .bind(id)
        .bind(user.tenant_id())
        .execute(&db)
        .await
        .map_err(map_db_error)?;
    if deleted.rows_affected() == 0 {
        return Err(ApiError::NotFound);
    }
    Ok(Json(ApiResponse::new(
        serde_json::json!({ "deleted": true }),
    )))
}

pub(super) async fn preview_template(
    user: AuthUser,
    Json(body): Json<PreviewBody>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "notification.manage")?;
    let variables = body.variables.unwrap_or_else(|| serde_json::json!({}));
    Ok(Json(ApiResponse::new(serde_json::json!({
        "title": render_template(&body.title, &variables),
        "body": render_template(&body.body, &variables),
    }))))
}

#[cfg(test)]
mod tests {
    use super::render_template;

    #[test]
    fn renders_known_placeholders_and_keeps_unknown_visible() {
        let vars = serde_json::json!({ "days": 3, "status": "approved" });
        assert_eq!(
            render_template("Leave {status} ({days} days) {unknown}", &vars),
            "Leave approved (3 days) {unknown}"
        );
    }
}
