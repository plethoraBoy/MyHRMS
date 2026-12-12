//! Confidential POSH case management. Restricted to the Internal Committee
//! (`posh.view` / `posh.manage`, granted explicitly — never to broad tenant
//! roles by seed). Every read/write still requires the permission; the UI
//! hiding the page is not the control.

use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use chrono::{DateTime, NaiveDate, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, PageRequest, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Serialize, FromRow)]
pub(super) struct PoshCaseRow {
    pub id: Uuid,
    pub case_ref: String,
    pub subject_employee_id: Option<Uuid>,
    pub category: String,
    pub status: String,
    pub summary: String,
    pub outcome: String,
    pub received_on: NaiveDate,
    pub target_close_on: Option<NaiveDate>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct PoshCreate {
    pub subject_employee_id: Option<Uuid>,
    pub category: Option<String>,
    pub summary: String,
    pub received_on: Option<NaiveDate>,
    pub target_close_on: Option<NaiveDate>,
}

#[derive(Debug, Deserialize)]
pub(super) struct PoshStatusBody {
    pub status: String,
    pub outcome: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct PoshQuery {
    pub status: Option<String>,
    #[serde(flatten)]
    pub page: PageRequest,
}

const CASE_SELECT: &str = r#"
    SELECT id, case_ref, subject_employee_id, category, status, summary, outcome,
           received_on, target_close_on, created_at, updated_at
    FROM servicedesk.posh_cases WHERE tenant_id = $1
"#;

fn can_transition(from: &str, to: &str) -> bool {
    matches!(
        (from, to),
        ("received", "inquiry")
            | ("received", "closed")
            | ("inquiry", "committee_review")
            | ("inquiry", "closed")
            | ("committee_review", "resolved")
            | ("resolved", "closed")
    )
}

pub(super) async fn create_case(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<PoshCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<PoshCaseRow>>)> {
    require(&user, "posh.manage")?;
    if let Some(employee_id) = body.subject_employee_id {
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM emp.employees WHERE id = $1 AND tenant_id = $2)",
        )
        .bind(employee_id)
        .bind(user.tenant_id())
        .fetch_one(&db)
        .await
        .map_err(map_db_error)?;
        if !exists {
            return Err(ApiError::Validation(
                "subject employee not found in your tenant".into(),
            ));
        }
    }
    let inserted: (Uuid,) = sqlx::query_as(
        r#"INSERT INTO servicedesk.posh_cases
           (tenant_id, case_ref, subject_employee_id, category, summary,
            received_on, target_close_on, created_by_user_id)
           VALUES ($1, '', $2, $3, $4, $5, $6, $7) RETURNING id"#,
    )
    .bind(user.tenant_id())
    .bind(body.subject_employee_id)
    .bind(
        body.category
            .unwrap_or_else(|| "workplace_harassment".into()),
    )
    .bind(non_empty(&body.summary, "summary")?)
    .bind(body.received_on.unwrap_or_else(|| Utc::now().date_naive()))
    .bind(body.target_close_on)
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    let case_ref = format!(
        "POSH-{}",
        inserted.0.simple().to_string()[..8].to_uppercase()
    );
    sqlx::query("UPDATE servicedesk.posh_cases SET case_ref = $2 WHERE id = $1")
        .bind(inserted.0)
        .bind(&case_ref)
        .execute(&db)
        .await
        .map_err(map_db_error)?;
    let row =
        sqlx::query_as::<_, PoshCaseRow>(sqlx::AssertSqlSafe(format!("{CASE_SELECT} AND id = $2")))
            .bind(user.tenant_id())
            .bind(inserted.0)
            .fetch_one(&db)
            .await
            .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_cases(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(query): Query<PoshQuery>,
) -> ApiResult<Json<ApiResponse<Vec<PoshCaseRow>>>> {
    require(&user, "posh.view")?;
    let (_, per_page) = query.page.validated()?;
    let rows = sqlx::query_as::<_, PoshCaseRow>(sqlx::AssertSqlSafe(format!(
        "{CASE_SELECT} AND ($2::text IS NULL OR status = $2) ORDER BY created_at DESC LIMIT $3 OFFSET $4"
    )))
    .bind(user.tenant_id())
    .bind(query.status)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn set_case_status(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<PoshStatusBody>,
) -> ApiResult<Json<ApiResponse<PoshCaseRow>>> {
    require(&user, "posh.manage")?;
    let current: Option<String> = sqlx::query_scalar(
        "SELECT status FROM servicedesk.posh_cases WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let current = current.ok_or(ApiError::NotFound)?;
    if !can_transition(&current, &body.status) {
        return Err(ApiError::Conflict(format!(
            "cannot move POSH case from {current} to {}",
            body.status
        )));
    }
    if body.status == "resolved"
        && body
            .outcome
            .as_deref()
            .map(str::trim)
            .unwrap_or("")
            .is_empty()
    {
        return Err(ApiError::Validation(
            "an outcome summary is required to resolve a case".into(),
        ));
    }
    sqlx::query(
        r#"UPDATE servicedesk.posh_cases
           SET status = $3, outcome = COALESCE($4, outcome), updated_at = now()
           WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(&body.status)
    .bind(body.outcome)
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    let row =
        sqlx::query_as::<_, PoshCaseRow>(sqlx::AssertSqlSafe(format!("{CASE_SELECT} AND id = $2")))
            .bind(user.tenant_id())
            .bind(id)
            .fetch_one(&db)
            .await
            .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}
