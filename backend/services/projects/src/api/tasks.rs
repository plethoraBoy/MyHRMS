use axum::Json;
use axum::extract::{Extension, Path};
use axum::http::StatusCode;
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};
use uuid::Uuid;

use super::dto::{TaskCreate, TaskRow, TaskUpdate};
use super::{ensure_employee_exists, load_visible_project};
use crate::domain::{TaskStatus, can_transition_task};

const TASK_SELECT: &str = r#"SELECT id, project_id, title, description, status,
       assignee_employee_id, due_date, created_at, updated_at
FROM proj.tasks"#;

pub(super) async fn list_tasks(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<TaskRow>>>> {
    require(&user, "projects.view")?;
    load_visible_project(&db, &user, id).await?;
    let rows = sqlx::query_as::<_, TaskRow>(sqlx::AssertSqlSafe(format!(
        "{TASK_SELECT} WHERE tenant_id = $1 AND project_id = $2 ORDER BY created_at"
    )))
    .bind(user.tenant_id())
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn create_task(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<TaskCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<TaskRow>>)> {
    require(&user, "projects.manage")?;
    load_visible_project(&db, &user, id).await?;
    if let Some(assignee) = body.assignee_employee_id {
        ensure_employee_exists(&db, user.tenant_id(), assignee, "assignee employee").await?;
    }
    let row = sqlx::query_as::<_, TaskRow>(
        r#"INSERT INTO proj.tasks (tenant_id, project_id, title, description, assignee_employee_id, due_date)
           VALUES ($1,$2,$3,$4,$5,$6)
           RETURNING id, project_id, title, description, status, assignee_employee_id, due_date, created_at, updated_at"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(non_empty(&body.title, "title")?)
    .bind(body.description.clone().unwrap_or_default())
    .bind(body.assignee_employee_id)
    .bind(body.due_date)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn update_task(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path((id, task_id)): Path<(Uuid, Uuid)>,
    Json(body): Json<TaskUpdate>,
) -> ApiResult<Json<ApiResponse<TaskRow>>> {
    require(&user, "projects.manage")?;
    load_visible_project(&db, &user, id).await?;
    if let Some(assignee) = body.assignee_employee_id {
        ensure_employee_exists(&db, user.tenant_id(), assignee, "assignee employee").await?;
    }
    let title = match &body.title {
        Some(v) => Some(non_empty(v, "title")?),
        None => None,
    };
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let current: Option<TaskRow> = sqlx::query_as::<_, TaskRow>(sqlx::AssertSqlSafe(format!(
        "{TASK_SELECT} WHERE id = $1 AND tenant_id = $2 AND project_id = $3 FOR UPDATE"
    )))
    .bind(task_id)
    .bind(user.tenant_id())
    .bind(id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let current = current.ok_or(ApiError::NotFound)?;

    let next_status: Option<String> = match &body.status {
        Some(raw) => {
            let parsed = TaskStatus::parse(raw)
                .ok_or_else(|| ApiError::Validation("invalid task status".into()))?;
            let from = TaskStatus::parse(&current.status).unwrap_or(TaskStatus::Todo);
            if !can_transition_task(from, parsed) {
                return Err(ApiError::Conflict(format!(
                    "task cannot move from {} to {}",
                    from.as_str(),
                    parsed.as_str()
                )));
            }
            Some(parsed.as_str().to_string())
        }
        None => None,
    };

    let row = sqlx::query_as::<_, TaskRow>(
        r#"UPDATE proj.tasks
           SET title = COALESCE($4, title),
               description = COALESCE($5, description),
               status = COALESCE($6, status),
               assignee_employee_id = COALESCE($7, assignee_employee_id),
               due_date = COALESCE($8, due_date),
               updated_at = now()
           WHERE id = $1 AND tenant_id = $2 AND project_id = $3
           RETURNING id, project_id, title, description, status, assignee_employee_id, due_date, created_at, updated_at"#,
    )
    .bind(task_id)
    .bind(user.tenant_id())
    .bind(id)
    .bind(title)
    .bind(body.description.clone())
    .bind(next_status)
    .bind(body.assignee_employee_id)
    .bind(body.due_date)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}

pub(super) async fn delete_task(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path((id, task_id)): Path<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    require(&user, "projects.manage")?;
    load_visible_project(&db, &user, id).await?;
    let affected =
        sqlx::query("DELETE FROM proj.tasks WHERE id = $1 AND tenant_id = $2 AND project_id = $3")
            .bind(task_id)
            .bind(user.tenant_id())
            .bind(id)
            .execute(&db)
            .await
            .map_err(map_db_error)?
            .rows_affected();
    if affected == 0 {
        return Err(ApiError::NotFound);
    }
    Ok(StatusCode::NO_CONTENT)
}
