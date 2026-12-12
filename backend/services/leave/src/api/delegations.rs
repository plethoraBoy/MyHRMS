use axum::Json;
use axum::extract::{Extension, Path};
use axum::http::StatusCode;
use chrono::{DateTime, NaiveDate, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Serialize, FromRow)]
pub(super) struct DelegationRow {
    pub id: Uuid,
    pub delegator_user_id: Uuid,
    pub delegate_user_id: Uuid,
    pub starts_on: NaiveDate,
    pub ends_on: NaiveDate,
    pub reason: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct DelegationCreate {
    pub delegate_user_id: Uuid,
    pub starts_on: NaiveDate,
    pub ends_on: NaiveDate,
    pub reason: Option<String>,
}

pub(super) async fn create_delegation(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<DelegationCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<DelegationRow>>)> {
    require(&user, "leave.approve")?;
    if body.ends_on < body.starts_on {
        return Err(ApiError::Validation(
            "ends_on cannot be before starts_on".into(),
        ));
    }
    if body.delegate_user_id == user.user_id() {
        return Err(ApiError::Validation(
            "you cannot delegate to yourself".into(),
        ));
    }
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM auth.users WHERE id = $1 AND tenant_id = $2)",
    )
    .bind(body.delegate_user_id)
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    if !exists {
        return Err(ApiError::Validation(
            "delegate user not found in your tenant".into(),
        ));
    }
    let row = sqlx::query_as::<_, DelegationRow>(
        r#"INSERT INTO leave.approval_delegations
           (tenant_id, delegator_user_id, delegate_user_id, starts_on, ends_on, reason)
           VALUES ($1,$2,$3,$4,$5,$6)
           RETURNING id, delegator_user_id, delegate_user_id, starts_on, ends_on, reason, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(user.user_id())
    .bind(body.delegate_user_id)
    .bind(body.starts_on)
    .bind(body.ends_on)
    .bind(body.reason.unwrap_or_default())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_my_delegations(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<DelegationRow>>>> {
    require(&user, "leave.approve")?;
    let rows = sqlx::query_as::<_, DelegationRow>(
        r#"SELECT id, delegator_user_id, delegate_user_id, starts_on, ends_on, reason, created_at
           FROM leave.approval_delegations
           WHERE tenant_id = $1 AND (delegator_user_id = $2 OR delegate_user_id = $2)
           ORDER BY starts_on DESC"#,
    )
    .bind(user.tenant_id())
    .bind(user.user_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn delete_delegation(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "leave.approve")?;
    let deleted = sqlx::query(
        "DELETE FROM leave.approval_delegations WHERE id = $1 AND tenant_id = $2 AND delegator_user_id = $3",
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(user.user_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    if deleted.rows_affected() == 0 {
        return Err(ApiError::NotFound);
    }
    Ok(Json(ApiResponse::new(
        serde_json::json!({ "deleted": true }),
    )))
}
