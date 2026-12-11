use axum::Json;
use axum::extract::Extension;
use chrono::NaiveTime;
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};

use super::dto::{PolicyResponse, PolicyUpdate};
use crate::policy::Policy;

pub(super) async fn load_policy(db: &Db, tenant: uuid::Uuid) -> ApiResult<Policy> {
    let row: Option<(NaiveTime, NaiveTime, i32, i32)> = sqlx::query_as(
        "SELECT shift_start, shift_end, grace_minutes, half_day_minutes FROM att.policies WHERE tenant_id = $1",
    )
    .bind(tenant)
    .fetch_optional(db)
    .await
    .map_err(map_db_error)?;
    Ok(match row {
        Some((shift_start, shift_end, grace_minutes, half_day_minutes)) => Policy {
            shift_start,
            shift_end,
            grace_minutes,
            half_day_minutes,
        },
        None => Policy::default(),
    })
}

pub(super) async fn get_policy(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<PolicyResponse>>> {
    require(&user, "attendance.view")?;
    let policy = load_policy(&db, user.tenant_id()).await?;
    Ok(Json(ApiResponse::new(PolicyResponse {
        shift_start: policy.shift_start.format("%H:%M").to_string(),
        shift_end: policy.shift_end.format("%H:%M").to_string(),
        grace_minutes: policy.grace_minutes,
        half_day_minutes: policy.half_day_minutes,
    })))
}

pub(super) async fn update_policy(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<PolicyUpdate>,
) -> ApiResult<Json<ApiResponse<PolicyResponse>>> {
    require(&user, "attendance.manage")?;
    let parse = |value: &str, field: &str| {
        NaiveTime::parse_from_str(value, "%H:%M")
            .map_err(|_| ApiError::Validation(format!("{field} must be HH:MM")))
    };
    let shift_start = parse(&body.shift_start, "shift_start")?;
    let shift_end = parse(&body.shift_end, "shift_end")?;
    if body.grace_minutes < 0 || body.grace_minutes > 120 {
        return Err(ApiError::Validation("grace_minutes must be 0..=120".into()));
    }
    if body.half_day_minutes < 60 || body.half_day_minutes > 720 {
        return Err(ApiError::Validation(
            "half_day_minutes must be 60..=720".into(),
        ));
    }
    sqlx::query(
        r#"INSERT INTO att.policies (tenant_id, shift_start, shift_end, grace_minutes, half_day_minutes)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (tenant_id) DO UPDATE
           SET shift_start = EXCLUDED.shift_start, shift_end = EXCLUDED.shift_end,
               grace_minutes = EXCLUDED.grace_minutes, half_day_minutes = EXCLUDED.half_day_minutes,
               updated_at = now()"#,
    )
    .bind(user.tenant_id())
    .bind(shift_start)
    .bind(shift_end)
    .bind(body.grace_minutes)
    .bind(body.half_day_minutes)
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(PolicyResponse {
        shift_start: shift_start.format("%H:%M").to_string(),
        shift_end: shift_end.format("%H:%M").to_string(),
        grace_minutes: body.grace_minutes,
        half_day_minutes: body.half_day_minutes,
    })))
}
