use axum::Json;
use axum::extract::{Extension, Path};
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::{Db, enqueue_event, map_db_error};
use hrms_security::{AuthUser, require};
use sqlx::FromRow;
use uuid::Uuid;

use super::dto::{StatusBody, TaskRow};
use super::{Clients, can_manage, my_employee};
use crate::domain::{TaskStatus, can_transition_task};

#[derive(FromRow)]
struct TaskWithCase {
    case_id: Uuid,
    assignee_user_id: Option<Uuid>,
    status: String,
    employee_id: Uuid,
}

pub(super) async fn set_task_status(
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
