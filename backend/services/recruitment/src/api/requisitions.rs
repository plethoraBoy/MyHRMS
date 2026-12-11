use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};
use uuid::Uuid;

use super::dto::{ApplicationRow, ListQuery, RequisitionCreate, RequisitionRow, StatusChange};

pub(super) async fn create_requisition(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<RequisitionCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<RequisitionRow>>)> {
    require(&user, "recruitment.manage")?;
    let title = non_empty(&body.title, "title")?;
    let openings = body.openings.unwrap_or(1);
    if openings < 1 {
        return Err(ApiError::Validation("openings must be at least 1".into()));
    }
    let company: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM org.companies WHERE id = $1 AND tenant_id = $2")
            .bind(body.company_id)
            .bind(user.tenant_id())
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?;
    if company.is_none() {
        return Err(ApiError::Validation(
            "company not found in your tenant".into(),
        ));
    }
    let row = sqlx::query_as::<_, RequisitionRow>(
        r#"INSERT INTO recruit.requisitions
           (tenant_id, company_id, department_id, title, description, employment_type, openings, requested_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           RETURNING id, company_id, department_id, title, description, employment_type, openings, status, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(body.company_id)
    .bind(body.department_id)
    .bind(title)
    .bind(body.description.unwrap_or_default())
    .bind(body.employment_type.unwrap_or_else(|| "full_time".into()))
    .bind(openings)
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_requisitions(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(query): Query<ListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<RequisitionRow>>>> {
    require(&user, "recruitment.view")?;
    let (_, per_page) = query.page.validated()?;
    let rows = sqlx::query_as::<_, RequisitionRow>(
        r#"SELECT id, company_id, department_id, title, description, employment_type, openings, status, created_at
           FROM recruit.requisitions
           WHERE tenant_id = $1 AND ($2::text IS NULL OR status = $2)
           ORDER BY created_at DESC LIMIT $3 OFFSET $4"#,
    )
    .bind(user.tenant_id())
    .bind(query.status)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn get_requisition(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "recruitment.view")?;
    let requisition = sqlx::query_as::<_, RequisitionRow>(
        r#"SELECT id, company_id, department_id, title, description, employment_type, openings, status, created_at
           FROM recruit.requisitions WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    let applications: Vec<ApplicationRow> = sqlx::query_as(
        r#"SELECT id, requisition_id, candidate_id, stage, created_at
           FROM recruit.applications WHERE tenant_id = $1 AND requisition_id = $2 ORDER BY created_at"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "requisition": requisition, "applications": applications
    }))))
}

pub(super) async fn set_requisition_status(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<StatusChange>,
) -> ApiResult<Json<ApiResponse<RequisitionRow>>> {
    require(&user, "recruitment.manage")?;
    if !["draft", "open", "on_hold", "closed"].contains(&body.status.as_str()) {
        return Err(ApiError::Validation("invalid requisition status".into()));
    }
    let row = sqlx::query_as::<_, RequisitionRow>(
        r#"UPDATE recruit.requisitions SET status = $3, updated_at = now()
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, company_id, department_id, title, description, employment_type, openings, status, created_at"#,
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
