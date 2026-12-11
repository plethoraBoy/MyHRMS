use axum::Json;
use axum::extract::Extension;
use axum::http::StatusCode;
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};
use uuid::Uuid;

use super::dto::{CourseCreate, CourseRow, ProgramCreate, ProgramRow};

pub(super) async fn create_program(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<ProgramCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<ProgramRow>>)> {
    require(&user, "learning.manage")?;
    let row = sqlx::query_as::<_, ProgramRow>(
        r#"INSERT INTO learn.programs (tenant_id, name, description) VALUES ($1,$2,$3)
           RETURNING id, name, description, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(non_empty(&body.name, "name")?)
    .bind(body.description.unwrap_or_default())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_programs(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<ProgramRow>>>> {
    require(&user, "learning.view")?;
    let rows = sqlx::query_as::<_, ProgramRow>(
        "SELECT id, name, description, created_at FROM learn.programs WHERE tenant_id = $1 ORDER BY name",
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn create_course(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CourseCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<CourseRow>>)> {
    require(&user, "learning.manage")?;
    let duration = body.duration_minutes.unwrap_or(60);
    if duration <= 0 {
        return Err(ApiError::Validation(
            "duration_minutes must be positive".into(),
        ));
    }
    if let Some(program) = body.program_id {
        let exists: Option<Uuid> =
            sqlx::query_scalar("SELECT id FROM learn.programs WHERE id = $1 AND tenant_id = $2")
                .bind(program)
                .bind(user.tenant_id())
                .fetch_optional(&db)
                .await
                .map_err(map_db_error)?;
        if exists.is_none() {
            return Err(ApiError::Validation(
                "program not found in your tenant".into(),
            ));
        }
    }
    let row = sqlx::query_as::<_, CourseRow>(
        r#"INSERT INTO learn.courses
           (tenant_id, program_id, title, description, category, duration_minutes, is_mandatory, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           RETURNING id, program_id, title, description, category, duration_minutes, is_mandatory, is_active, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(body.program_id)
    .bind(non_empty(&body.title, "title")?)
    .bind(body.description.unwrap_or_default())
    .bind(body.category.unwrap_or_else(|| "general".into()))
    .bind(duration)
    .bind(body.is_mandatory.unwrap_or(false))
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_courses(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<CourseRow>>>> {
    require(&user, "learning.view")?;
    let rows = sqlx::query_as::<_, CourseRow>(
        r#"SELECT id, program_id, title, description, category, duration_minutes, is_mandatory, is_active, created_at
           FROM learn.courses WHERE tenant_id = $1 ORDER BY is_mandatory DESC, title"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}
