use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, is_elevated, require};
use rust_decimal::Decimal;
use uuid::Uuid;

use super::dto::{GoalCreate, GoalRow, GoalUpdate, ListQuery};
use super::{Clients, resolve_employee_id, scope};
use crate::domain::{valid_progress, weights_within_limit};

pub(super) async fn list_goals(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<ListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<GoalRow>>>> {
    require(&user, "performance.view")?;
    let (_, per_page) = query.page.validated()?;
    let scope = scope(&clients, &user).await?;
    let ids = scope.clone().unwrap_or_default();
    let rows = sqlx::query_as::<_, GoalRow>(
        r#"SELECT id, cycle_id, employee_id, title, description, category, weight, progress, status, created_at
           FROM perf.goals
           WHERE tenant_id = $1
             AND ($2::boolean = true OR employee_id = ANY($3))
             AND ($4::uuid IS NULL OR employee_id = $4)
             AND ($5::uuid IS NULL OR cycle_id = $5)
           ORDER BY created_at DESC LIMIT $6 OFFSET $7"#,
    )
    .bind(user.tenant_id())
    .bind(scope.is_none())
    .bind(&ids)
    .bind(query.employee_id)
    .bind(query.cycle_id)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn create_goal(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Json(body): Json<GoalCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<GoalRow>>)> {
    require(&user, "performance.view")?;
    let elevated = is_elevated(&user.0.roles);
    let mine = resolve_employee_id(&clients, user.tenant_id(), user.user_id()).await;
    let employee_id = match body.employee_id {
        Some(requested) if !elevated && Some(requested) != mine => return Err(ApiError::Forbidden),
        Some(requested) => requested,
        None => mine.ok_or(ApiError::Validation(
            "no employee record is linked to your account".into(),
        ))?,
    };
    let weight = body.weight.unwrap_or(Decimal::ZERO);
    if !(Decimal::ZERO..=Decimal::from(100)).contains(&weight) {
        return Err(ApiError::Validation("weight must be 0..=100".into()));
    }
    let existing: Decimal = sqlx::query_scalar(
        r#"SELECT COALESCE(sum(weight), 0) FROM perf.goals
           WHERE tenant_id = $1 AND employee_id = $2
             AND ($3::uuid IS NULL AND cycle_id IS NULL OR cycle_id = $3)"#,
    )
    .bind(user.tenant_id())
    .bind(employee_id)
    .bind(body.cycle_id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    if !weights_within_limit(existing, weight) {
        return Err(ApiError::Validation(
            "total goal weight for this cycle would exceed 100%".into(),
        ));
    }
    let row = sqlx::query_as::<_, GoalRow>(
        r#"INSERT INTO perf.goals (tenant_id, cycle_id, employee_id, title, description, category, weight)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           RETURNING id, cycle_id, employee_id, title, description, category, weight, progress, status, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(body.cycle_id)
    .bind(employee_id)
    .bind(non_empty(&body.title, "title")?)
    .bind(body.description.unwrap_or_default())
    .bind(body.category.unwrap_or_else(|| "individual".into()))
    .bind(weight)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn update_goal(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
    Json(body): Json<GoalUpdate>,
) -> ApiResult<Json<ApiResponse<GoalRow>>> {
    require(&user, "performance.view")?;
    if let Some(progress) = body.progress
        && !valid_progress(progress)
    {
        return Err(ApiError::Validation("progress must be 0..=100".into()));
    }
    if let Some(status) = &body.status
        && !["draft", "active", "achieved", "missed"].contains(&status.as_str())
    {
        return Err(ApiError::Validation("invalid goal status".into()));
    }
    let owner: Option<Uuid> =
        sqlx::query_scalar("SELECT employee_id FROM perf.goals WHERE id = $1 AND tenant_id = $2")
            .bind(id)
            .bind(user.tenant_id())
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?;
    let owner = owner.ok_or(ApiError::NotFound)?;
    if !is_elevated(&user.0.roles) {
        let mine = resolve_employee_id(&clients, user.tenant_id(), user.user_id()).await;
        if mine != Some(owner) {
            return Err(ApiError::Forbidden);
        }
    }
    let row = sqlx::query_as::<_, GoalRow>(
        r#"UPDATE perf.goals
           SET progress = COALESCE($3, progress), status = COALESCE($4, status), updated_at = now()
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, cycle_id, employee_id, title, description, category, weight, progress, status, created_at"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(body.progress)
    .bind(body.status.as_deref())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}
