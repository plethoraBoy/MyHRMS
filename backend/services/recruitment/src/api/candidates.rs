use axum::Json;
use axum::extract::{Extension, Query};
use axum::http::StatusCode;
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};

use super::dto::{CandidateCreate, CandidateRow, ListQuery};

pub(super) async fn create_candidate(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CandidateCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<CandidateRow>>)> {
    require(&user, "recruitment.manage")?;
    let email = non_empty(&body.email, "email")?.to_lowercase();
    if !email.contains('@') {
        return Err(ApiError::Validation("valid email required".into()));
    }
    let row = sqlx::query_as::<_, CandidateRow>(
        r#"INSERT INTO recruit.candidates (tenant_id, first_name, last_name, email, phone, source)
           VALUES ($1,$2,$3,$4,$5,$6)
           RETURNING id, first_name, last_name, email, phone, source, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(non_empty(&body.first_name, "first_name")?)
    .bind(non_empty(&body.last_name, "last_name")?)
    .bind(email)
    .bind(body.phone)
    .bind(body.source.unwrap_or_else(|| "direct".into()))
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_candidates(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(query): Query<ListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<CandidateRow>>>> {
    require(&user, "recruitment.view")?;
    let (_, per_page) = query.page.validated()?;
    let rows = sqlx::query_as::<_, CandidateRow>(
        r#"SELECT id, first_name, last_name, email, phone, source, created_at
           FROM recruit.candidates WHERE tenant_id = $1
           ORDER BY created_at DESC LIMIT $2 OFFSET $3"#,
    )
    .bind(user.tenant_id())
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}
