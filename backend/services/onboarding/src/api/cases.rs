use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::{Db, enqueue_event, map_db_error};
use hrms_security::{AuthUser, require};
use uuid::Uuid;

use super::dto::{CaseCreate, CaseDetail, CaseRow, ListQuery, StatusBody, TaskRow};
use super::templates::load_template;
use super::{Clients, can_manage, ensure_employee_exists, my_employee};
use crate::domain::{CaseStatus, TaskStatus, can_complete_case, can_transition_case};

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

pub(super) async fn list_cases(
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

pub(super) async fn load_case(db: &Db, tenant: Uuid, id: Uuid) -> ApiResult<CaseRow> {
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

pub(super) async fn get_case(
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

pub(super) async fn create_case(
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

pub(super) async fn set_case_status(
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
