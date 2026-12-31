use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{InternalAuth, hash_password};
use uuid::Uuid;

use super::dto::CreateUserRequest;

#[derive(serde::Deserialize)]
pub(super) struct DeleteUserQuery {
    pub tenant_id: Uuid,
}

/// Called by the employee service during onboarding with an internal token.
/// The tenant id is supplied by the caller service, not by an end user.
pub(super) async fn internal_create_user(
    _auth: InternalAuth,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateUserRequest>,
) -> ApiResult<(StatusCode, Json<ApiResponse<serde_json::Value>>)> {
    // The account is created in the target tenant's database.
    let db = hrms_database::pool_for_tenant(&db, body.tenant_id, 5).await?;
    let email = non_empty(&body.email, "email")?.to_lowercase();
    let full_name = non_empty(&body.full_name, "full_name")?;
    if !email.contains('@') || body.password.len() < 12 {
        return Err(ApiError::Validation(
            "valid email and 12+ character password required".into(),
        ));
    }
    // Employee onboarding only grants these three; a client must not be able
    // to mint an admin by supplying a role name in the account payload.
    const ONBOARD_ROLES: [&str; 3] = ["employee", "manager", "hr_manager"];
    if body
        .roles
        .iter()
        .any(|r| !ONBOARD_ROLES.contains(&r.as_str()))
    {
        return Err(ApiError::Forbidden);
    }
    let hash = hash_password(&body.password)?;
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let user_id: Uuid = sqlx::query_scalar(
        r#"INSERT INTO auth.users (tenant_id, email, full_name, password_hash)
           VALUES ($1, $2, $3, $4) RETURNING id"#,
    )
    .bind(body.tenant_id)
    .bind(&email)
    .bind(full_name)
    .bind(hash)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    for role in body.roles {
        let role_id: Option<Uuid> =
            sqlx::query_scalar("SELECT id FROM auth.roles WHERE name = $1 AND tenant_id IS NULL")
                .bind(role)
                .fetch_optional(&mut *tx)
                .await
                .map_err(map_db_error)?;
        if let Some(role_id) = role_id {
            sqlx::query("INSERT INTO auth.user_roles (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING")
                .bind(user_id)
                .bind(role_id)
                .execute(&mut *tx)
                .await
                .map_err(map_db_error)?;
        }
    }
    tx.commit().await.map_err(map_db_error)?;
    Ok((
        StatusCode::CREATED,
        Json(ApiResponse::new(serde_json::json!({ "user_id": user_id }))),
    ))
}

/// Current credential/token version for a user. The gateway compares a JWT's
/// `ver` claim against this to reject tokens issued before a password change,
/// admin session revoke or suspension. Lives in the tenant database (auth
/// schema is per-tenant); the caller supplies the tenant from the verified
/// JWT, never from a client body. Internal token only.
pub(super) async fn internal_token_version(
    _auth: InternalAuth,
    Extension(db): Extension<Db>,
    Path(user_id): Path<Uuid>,
    Query(query): Query<DeleteUserQuery>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    let db = hrms_database::pool_for_tenant(&db, query.tenant_id, 5).await?;
    let token_version: i32 =
        sqlx::query_scalar("SELECT token_version FROM auth.users WHERE id = $1")
            .bind(user_id)
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?
            .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "user_id": user_id,
        "tenant_id": query.tenant_id,
        "token_version": token_version,
    }))))
}

/// Compensating delete for employee-create: the employee service provisions a
/// login first, so if its own insert then fails it can remove the orphaned
/// account here. Tenant-scoped; user_roles/refresh tokens cascade.
pub(super) async fn internal_delete_user(
    _auth: InternalAuth,
    Extension(db): Extension<Db>,
    Path(user_id): Path<Uuid>,
    Query(query): Query<DeleteUserQuery>,
) -> ApiResult<(StatusCode, Json<ApiResponse<serde_json::Value>>)> {
    let db = hrms_database::pool_for_tenant(&db, query.tenant_id, 5).await?;
    let mut tx = db.begin().await.map_err(map_db_error)?;
    sqlx::query("DELETE FROM auth.users WHERE id = $1 AND tenant_id = $2")
        .bind(user_id)
        .bind(query.tenant_id)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok((
        StatusCode::OK,
        Json(ApiResponse::new(serde_json::json!({ "deleted": true }))),
    ))
}
