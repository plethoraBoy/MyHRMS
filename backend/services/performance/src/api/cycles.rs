use axum::Json;
use axum::extract::{Extension, Path};
use axum::http::StatusCode;
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};
use uuid::Uuid;

use super::dto::{CompetencyCreate, CompetencyRow, CycleCreate, CycleRow, StatusChange};

pub(super) async fn create_cycle(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CycleCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<CycleRow>>)> {
    require(&user, "performance.manage")?;
    if body.period_end < body.period_start {
        return Err(ApiError::Validation(
            "period_end must not precede period_start".into(),
        ));
    }
    let row = sqlx::query_as::<_, CycleRow>(
        r#"INSERT INTO perf.cycles (tenant_id, name, period_start, period_end, created_by)
           VALUES ($1,$2,$3,$4,$5) RETURNING id, name, period_start, period_end, status, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(non_empty(&body.name, "name")?)
    .bind(body.period_start)
    .bind(body.period_end)
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_cycles(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<CycleRow>>>> {
    require(&user, "performance.view")?;
    let rows = sqlx::query_as::<_, CycleRow>(
        r#"SELECT id, name, period_start, period_end, status, created_at
           FROM perf.cycles WHERE tenant_id = $1 ORDER BY period_start DESC"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn set_cycle_status(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<StatusChange>,
) -> ApiResult<Json<ApiResponse<CycleRow>>> {
    require(&user, "performance.manage")?;
    if !["draft", "active", "review", "calibration", "closed"].contains(&body.status.as_str()) {
        return Err(ApiError::Validation("invalid cycle status".into()));
    }
    let row = sqlx::query_as::<_, CycleRow>(
        r#"UPDATE perf.cycles SET status = $3 WHERE id = $1 AND tenant_id = $2
           RETURNING id, name, period_start, period_end, status, created_at"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(&body.status)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(row)))
}

pub(super) async fn list_competencies(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<CompetencyRow>>>> {
    require(&user, "performance.view")?;
    let rows = sqlx::query_as::<_, CompetencyRow>(
        r#"SELECT DISTINCT ON (name) id, name, description FROM perf.competencies
           WHERE tenant_id IS NULL OR tenant_id = $1
           ORDER BY name, tenant_id NULLS LAST"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn create_competency(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CompetencyCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<CompetencyRow>>)> {
    require(&user, "performance.manage")?;
    let row = sqlx::query_as::<_, CompetencyRow>(
        r#"INSERT INTO perf.competencies (tenant_id, name, description) VALUES ($1,$2,$3)
           RETURNING id, name, description"#,
    )
    .bind(user.tenant_id())
    .bind(non_empty(&body.name, "name")?)
    .bind(body.description.unwrap_or_default())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}
