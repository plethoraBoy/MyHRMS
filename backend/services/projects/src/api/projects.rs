use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use hrms_common::{ApiError, ApiResponse, ApiResult, PageRequest, non_empty};
use hrms_database::{Db, enqueue_event, map_db_error};
use hrms_security::{AuthUser, require};
use rust_decimal::Decimal;
use uuid::Uuid;

use super::dto::{
    MemberCreate, MemberRow, MilestoneCreate, MilestoneRow, MilestoneUpdate, ProjectCreate,
    ProjectQuery, ProjectRow, ProjectUpdate,
};
use super::{caller_employee_id, can_manage, ensure_employee_exists, load_visible_project};
use crate::domain::{ProjectStatus, can_transition_project};

const PROJECT_SELECT: &str = r#"SELECT p.id, p.code, p.name, p.description, p.status,
       p.owner_employee_id, p.start_date, p.end_date, p.budget_amount, p.currency,
       p.created_at, p.updated_at
FROM proj.projects p"#;

pub(super) async fn create_project(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<ProjectCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<ProjectRow>>)> {
    require(&user, "projects.manage")?;
    let name = non_empty(&body.name, "name")?;
    let code = non_empty(&body.code, "code")?.to_uppercase();
    if let (Some(start), Some(end)) = (body.start_date, body.end_date)
        && end < start
    {
        return Err(ApiError::Validation(
            "end_date cannot be before start_date".into(),
        ));
    }
    if let Some(budget) = body.budget_amount
        && budget < Decimal::ZERO
    {
        return Err(ApiError::Validation(
            "budget_amount cannot be negative".into(),
        ));
    }
    let currency = body
        .currency
        .clone()
        .unwrap_or_else(|| "INR".into())
        .to_uppercase();
    if currency.len() != 3 || !currency.bytes().all(|b| b.is_ascii_alphabetic()) {
        return Err(ApiError::Validation(
            "currency must be a 3-letter code".into(),
        ));
    }
    if let Some(owner) = body.owner_employee_id {
        ensure_employee_exists(&db, user.tenant_id(), owner, "owner employee").await?;
    }
    let row = sqlx::query_as::<_, ProjectRow>(
        r#"INSERT INTO proj.projects
           (tenant_id, code, name, description, owner_employee_id, start_date, end_date, budget_amount, currency)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           RETURNING id, code, name, description, status, owner_employee_id,
                     start_date, end_date, budget_amount, currency, created_at, updated_at"#,
    )
    .bind(user.tenant_id())
    .bind(code)
    .bind(name)
    .bind(body.description.clone().unwrap_or_default())
    .bind(body.owner_employee_id)
    .bind(body.start_date)
    .bind(body.end_date)
    .bind(body.budget_amount)
    .bind(currency)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_projects(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(query): Query<ProjectQuery>,
    Query(page): Query<PageRequest>,
) -> ApiResult<Json<ApiResponse<Vec<ProjectRow>>>> {
    require(&user, "projects.view")?;
    let (_, per_page) = page.validated()?;
    let manage = can_manage(&user);
    let mine: Option<Uuid> = if manage {
        None
    } else {
        caller_employee_id(&db, &user).await?
    };
    let rows = sqlx::query_as::<_, ProjectRow>(sqlx::AssertSqlSafe(format!(
        r#"{PROJECT_SELECT}
           WHERE p.tenant_id = $1
             AND ($2::text IS NULL OR p.status = $2)
             AND ($3::boolean = true OR p.owner_employee_id = $4
                  OR EXISTS (SELECT 1 FROM proj.project_members m
                             WHERE m.project_id = p.id AND m.employee_id = $4))
           ORDER BY p.name LIMIT $5 OFFSET $6"#
    )))
    .bind(user.tenant_id())
    .bind(query.status)
    .bind(manage)
    .bind(mine)
    .bind(per_page)
    .bind(page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn get_project(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<ProjectRow>>> {
    require(&user, "projects.view")?;
    Ok(Json(ApiResponse::new(
        load_visible_project(&db, &user, id).await?,
    )))
}

pub(super) async fn update_project(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<ProjectUpdate>,
) -> ApiResult<Json<ApiResponse<ProjectRow>>> {
    require(&user, "projects.manage")?;
    let name = match &body.name {
        Some(v) => Some(non_empty(v, "name")?),
        None => None,
    };
    if let Some(budget) = body.budget_amount
        && budget < Decimal::ZERO
    {
        return Err(ApiError::Validation(
            "budget_amount cannot be negative".into(),
        ));
    }
    if let Some(owner) = body.owner_employee_id {
        ensure_employee_exists(&db, user.tenant_id(), owner, "owner employee").await?;
    }
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let current: Option<ProjectRow> = sqlx::query_as::<_, ProjectRow>(sqlx::AssertSqlSafe(
        format!("{PROJECT_SELECT} WHERE p.id = $1 AND p.tenant_id = $2 FOR UPDATE"),
    ))
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let current = current.ok_or(ApiError::NotFound)?;

    let next_status: Option<String> = match &body.status {
        Some(raw) => {
            let parsed = ProjectStatus::parse(raw)
                .ok_or_else(|| ApiError::Validation("invalid project status".into()))?;
            let from = ProjectStatus::parse(&current.status).unwrap_or(ProjectStatus::Planned);
            if !can_transition_project(from, parsed) {
                return Err(ApiError::Conflict(format!(
                    "project cannot move from {} to {}",
                    from.as_str(),
                    parsed.as_str()
                )));
            }
            Some(parsed.as_str().to_string())
        }
        None => None,
    };
    if let (Some(start), Some(end)) = (
        body.start_date.or(current.start_date),
        body.end_date.or(current.end_date),
    ) && end < start
    {
        return Err(ApiError::Validation(
            "end_date cannot be before start_date".into(),
        ));
    }
    let row = sqlx::query_as::<_, ProjectRow>(
        r#"UPDATE proj.projects
           SET name = COALESCE($3, name),
               description = COALESCE($4, description),
               status = COALESCE($5, status),
               owner_employee_id = COALESCE($6, owner_employee_id),
               start_date = COALESCE($7, start_date),
               end_date = COALESCE($8, end_date),
               budget_amount = COALESCE($9, budget_amount),
               currency = COALESCE($10, currency),
               updated_at = now()
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, code, name, description, status, owner_employee_id,
                     start_date, end_date, budget_amount, currency, created_at, updated_at"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(name)
    .bind(body.description.clone())
    .bind(next_status)
    .bind(body.owner_employee_id)
    .bind(body.start_date)
    .bind(body.end_date)
    .bind(body.budget_amount)
    .bind(body.currency.clone().map(|c| c.to_uppercase()))
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    enqueue_event(
        &mut *tx,
        user.tenant_id(),
        "project",
        id,
        "project.updated",
        serde_json::json!({ "project_id": id, "status": row.status }),
    )
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}

pub(super) async fn list_members(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<MemberRow>>>> {
    require(&user, "projects.view")?;
    load_visible_project(&db, &user, id).await?;
    let rows = sqlx::query_as::<_, MemberRow>(
        r#"SELECT project_id, employee_id, role, created_at
           FROM proj.project_members
           WHERE tenant_id = $1 AND project_id = $2
           ORDER BY created_at"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn add_member(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<MemberCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<MemberRow>>)> {
    require(&user, "projects.manage")?;
    load_visible_project(&db, &user, id).await?;
    ensure_employee_exists(&db, user.tenant_id(), body.employee_id, "member employee").await?;
    sqlx::query(
        r#"INSERT INTO proj.project_members (tenant_id, project_id, employee_id, role)
           VALUES ($1,$2,$3,$4) ON CONFLICT (project_id, employee_id) DO NOTHING"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(body.employee_id)
    .bind(body.role.clone().unwrap_or_else(|| "member".into()))
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    let row = sqlx::query_as::<_, MemberRow>(
        r#"SELECT project_id, employee_id, role, created_at
           FROM proj.project_members
           WHERE tenant_id = $1 AND project_id = $2 AND employee_id = $3"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(body.employee_id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn remove_member(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path((id, employee_id)): Path<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    require(&user, "projects.manage")?;
    load_visible_project(&db, &user, id).await?;
    let affected = sqlx::query(
        "DELETE FROM proj.project_members WHERE tenant_id = $1 AND project_id = $2 AND employee_id = $3",
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(employee_id)
    .execute(&db)
    .await
    .map_err(map_db_error)?
    .rows_affected();
    if affected == 0 {
        return Err(ApiError::NotFound);
    }
    Ok(StatusCode::NO_CONTENT)
}

pub(super) async fn list_milestones(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<MilestoneRow>>>> {
    require(&user, "projects.view")?;
    load_visible_project(&db, &user, id).await?;
    let rows = sqlx::query_as::<_, MilestoneRow>(
        r#"SELECT id, project_id, title, due_date, done, created_at
           FROM proj.milestones
           WHERE tenant_id = $1 AND project_id = $2
           ORDER BY due_date NULLS LAST, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn create_milestone(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<MilestoneCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<MilestoneRow>>)> {
    require(&user, "projects.manage")?;
    load_visible_project(&db, &user, id).await?;
    let row = sqlx::query_as::<_, MilestoneRow>(
        r#"INSERT INTO proj.milestones (tenant_id, project_id, title, due_date)
           VALUES ($1,$2,$3,$4)
           RETURNING id, project_id, title, due_date, done, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(non_empty(&body.title, "title")?)
    .bind(body.due_date)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn update_milestone(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path((id, milestone_id)): Path<(Uuid, Uuid)>,
    Json(body): Json<MilestoneUpdate>,
) -> ApiResult<Json<ApiResponse<MilestoneRow>>> {
    require(&user, "projects.manage")?;
    load_visible_project(&db, &user, id).await?;
    let title = match &body.title {
        Some(v) => Some(non_empty(v, "title")?),
        None => None,
    };
    let row = sqlx::query_as::<_, MilestoneRow>(
        r#"UPDATE proj.milestones
           SET title = COALESCE($4, title),
               due_date = COALESCE($5, due_date),
               done = COALESCE($6, done)
           WHERE id = $1 AND tenant_id = $2 AND project_id = $3
           RETURNING id, project_id, title, due_date, done, created_at"#,
    )
    .bind(milestone_id)
    .bind(user.tenant_id())
    .bind(id)
    .bind(title)
    .bind(body.due_date)
    .bind(body.done)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(row)))
}
