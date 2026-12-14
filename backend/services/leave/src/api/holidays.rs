use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};
use uuid::Uuid;

use super::dto::{CreateHolidayRequest, Holiday, HolidayQuery};

/// Tenant holidays, optionally filtered to one calendar year. Holidays are
/// excluded from working-day counts in leave applications.
pub(super) async fn list_holidays(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(query): Query<HolidayQuery>,
) -> ApiResult<Json<ApiResponse<Vec<Holiday>>>> {
    require(&user, "leave.view")?;
    let rows = sqlx::query_as::<_, Holiday>(
        r#"SELECT id, holiday_date, name, country_code, created_at
           FROM leave.holidays
           WHERE tenant_id = $1
             AND ($2::integer IS NULL OR EXTRACT(YEAR FROM holiday_date) = $2)
           ORDER BY holiday_date LIMIT 366"#,
    )
    .bind(user.tenant_id())
    .bind(query.year)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn create_holiday(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateHolidayRequest>,
) -> ApiResult<(StatusCode, Json<ApiResponse<Holiday>>)> {
    require(&user, "leave.holidays.manage")?;
    let name = non_empty(&body.name, "name")?;
    let country = match &body.country_code {
        Some(value) => {
            let code = value.trim().to_uppercase();
            if code.len() != 2 || !code.bytes().all(|b| b.is_ascii_alphabetic()) {
                return Err(ApiError::Validation(
                    "country_code must be two letters".into(),
                ));
            }
            Some(code)
        }
        None => None,
    };
    let row = sqlx::query_as::<_, Holiday>(
        r#"INSERT INTO leave.holidays (tenant_id, holiday_date, name, country_code)
           VALUES ($1,$2,$3,$4)
           RETURNING id, holiday_date, name, country_code, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(body.holiday_date)
    .bind(name)
    .bind(country)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn delete_holiday(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    require(&user, "leave.holidays.manage")?;
    let affected = sqlx::query("DELETE FROM leave.holidays WHERE id = $1 AND tenant_id = $2")
        .bind(id)
        .bind(user.tenant_id())
        .execute(&db)
        .await
        .map_err(map_db_error)?
        .rows_affected();
    if affected == 0 {
        return Err(ApiError::NotFound);
    }
    Ok(StatusCode::NO_CONTENT)
}
