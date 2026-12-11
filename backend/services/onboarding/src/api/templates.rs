use axum::Json;
use axum::extract::Extension;
use axum::http::StatusCode;
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};
use uuid::Uuid;

use super::dto::{TemplateCreate, TemplateRow};

pub(super) async fn list_templates(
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

pub(super) async fn load_template(db: &Db, tenant: Uuid, id: Uuid) -> ApiResult<TemplateRow> {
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

pub(super) async fn create_template(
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
