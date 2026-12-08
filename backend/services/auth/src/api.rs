use axum::extract::Extension;
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, PageRequest, non_empty};
use hrms_database::{Db, health};
use hrms_security::{
    AuthUser, InternalAuth, InternalToken, JwtConfig, hash_password, verify_password,
};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use crate::policy;

#[derive(Clone, FromRow)]
struct UserRow {
    id: Uuid,
    tenant_id: Uuid,
    email: String,
    full_name: String,
    password_hash: String,
    status: String,
    failed_attempts: i32,
    locked_until: Option<DateTime<Utc>>,
    mfa_enabled: bool,
    mfa_secret: Option<String>,
    mfa_recovery_codes: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    pub tenant_slug: String,
    pub email: String,
    pub password: String,
    /// Required only when the account has MFA enabled; the first attempt
    /// answers 401 MFA_REQUIRED so the client can prompt for it.
    pub totp_code: Option<String>,
}

#[derive(Serialize)]
pub struct LoginResponse {
    pub access_token: String,
    pub token_type: &'static str,
    pub expires_in: i64,
    pub user_id: Uuid,
    pub tenant_id: Uuid,
    pub email: String,
    pub full_name: String,
    pub roles: Vec<String>,
    pub permissions: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct CreateUserRequest {
    pub tenant_id: Uuid,
    pub email: String,
    pub full_name: String,
    pub password: String,
    pub roles: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct AuditQuery {
    #[serde(flatten)]
    pub page: PageRequest,
}

pub fn router(db: Db, jwt: JwtConfig, internal_token: String) -> Router {
    Router::new()
        .route("/healthz", get(healthz))
        .route("/readyz", get(readyz))
        .route("/api/v1/auth/login", post(login))
        .route("/api/v1/auth/me", get(me))
        .route("/api/v1/auth/logout", post(logout))
        .route("/api/v1/auth/audit", get(audit))
        .merge(crate::mfa::routes())
        .route("/internal/users", post(internal_create_user))
        .layer(Extension(db))
        .layer(Extension(jwt))
        .layer(Extension(InternalToken(internal_token)))
}

async fn healthz(Extension(db): Extension<Db>) -> StatusCode {
    if health(&db).await {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    }
}

async fn readyz(Extension(db): Extension<Db>) -> StatusCode {
    if health(&db).await {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    }
}

async fn login(
    Extension(db): Extension<Db>,
    Extension(jwt): Extension<JwtConfig>,
    Json(body): Json<LoginRequest>,
) -> ApiResult<Json<ApiResponse<LoginResponse>>> {
    let tenant_slug = non_empty(&body.tenant_slug, "tenant_slug")?;
    let email = non_empty(&body.email, "email")?;
    if !email.contains('@') || body.password.is_empty() {
        return Err(ApiError::Validation(
            "valid email and password required".into(),
        ));
    }

    let row = sqlx::query_as::<_, UserRow>(
        r#"SELECT u.id, u.tenant_id, u.email, u.full_name, u.password_hash,
                  u.status, u.failed_attempts, u.locked_until,
                  u.mfa_enabled, u.mfa_secret, u.mfa_recovery_codes
           FROM auth.users u
           JOIN org.tenants t ON t.id = u.tenant_id
           WHERE t.slug = $1 AND lower(u.email) = lower($2)"#,
    )
    .bind(&tenant_slug)
    .bind(&email)
    .fetch_optional(&db)
    .await
    .map_err(db_error)?;

    let row = row.ok_or(ApiError::Unauthorized)?;
    let now = Utc::now();
    if policy::is_locked(row.locked_until, now) {
        return Err(ApiError::Locked(
            "account locked after repeated failures".into(),
        ));
    }
    if row.status != "active" {
        return Err(ApiError::Forbidden);
    }

    let password_ok = verify_password(&body.password, &row.password_hash)?;
    if !password_ok {
        register_failure(&db, &row, now).await?;
        // Deliberately generic: never reveal whether the email exists.
        return Err(ApiError::Unauthorized);
    }

    // Second factor: enforced after the password, before any token is issued.
    if row.mfa_enabled {
        let code = body.totp_code.as_deref().map(str::trim).unwrap_or("");
        if code.is_empty() {
            return Err(ApiError::MfaRequired);
        }
        let secret = row.mfa_secret.as_deref().unwrap_or("");
        let totp_ok = crate::mfa::verify_code(secret, &row.email, code);
        let recovery_ok = if totp_ok {
            false
        } else {
            let mut stored = row.mfa_recovery_codes.clone();
            if crate::mfa::consume_recovery_code(&mut stored, code) {
                sqlx::query("UPDATE auth.users SET mfa_recovery_codes = $1 WHERE id = $2")
                    .bind(&stored)
                    .bind(row.id)
                    .execute(&db)
                    .await
                    .map_err(db_error)?;
                true
            } else {
                false
            }
        };
        if !(totp_ok || recovery_ok) {
            register_failure(&db, &row, now).await?;
            return Err(ApiError::Unauthorized);
        }
    }

    sqlx::query("UPDATE auth.users SET failed_attempts = 0, locked_until = NULL WHERE id = $1")
        .bind(row.id)
        .execute(&db)
        .await
        .map_err(db_error)?;

    let roles: Vec<String> = sqlx::query_scalar(
        r#"SELECT r.name FROM auth.roles r
           JOIN auth.user_roles ur ON ur.role_id = r.id
           WHERE ur.user_id = $1"#,
    )
    .bind(row.id)
    .fetch_all(&db)
    .await
    .map_err(db_error)?;

    let permissions: Vec<String> = sqlx::query_scalar(
        r#"SELECT DISTINCT rp.permission_code FROM auth.role_permissions rp
           JOIN auth.user_roles ur ON ur.role_id = rp.role_id
           WHERE ur.user_id = $1"#,
    )
    .bind(row.id)
    .fetch_all(&db)
    .await
    .map_err(db_error)?;

    // shortcut: stateless JWT logout cannot revoke a token before expiry;
    // upgrade to a refresh-token store with a revocation list when sessions are required.
    let expires_in: i64 = std::env::var("ACCESS_TOKEN_TTL_SECONDS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(900);
    let token = hrms_security::issue(
        &jwt,
        row.id,
        row.tenant_id,
        roles.clone(),
        permissions.clone(),
        expires_in,
    )?;
    write_audit(
        &db,
        row.tenant_id,
        Some(row.id),
        "login.success",
        "user",
        row.id,
        None,
    )
    .await;

    Ok(Json(ApiResponse::new(LoginResponse {
        access_token: token,
        token_type: "Bearer",
        expires_in,
        user_id: row.id,
        tenant_id: row.tenant_id,
        email: row.email,
        full_name: row.full_name,
        roles,
        permissions,
    })))
}

async fn me(user: AuthUser) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    Ok(Json(ApiResponse::new(serde_json::json!({
        "user_id": user.user_id(),
        "tenant_id": user.tenant_id(),
        "roles": user.0.roles,
        "permissions": user.0.perms,
    }))))
}

async fn logout(user: AuthUser) -> StatusCode {
    // Nothing to invalidate server-side in the stateless slice; the client discards it.
    tracing::info!(user_id = %user.user_id(), "logout");
    StatusCode::NO_CONTENT
}

async fn audit(
    user: AuthUser,
    Extension(db): Extension<Db>,
    axum::extract::Query(query): axum::extract::Query<AuditQuery>,
) -> ApiResult<Json<ApiResponse<Vec<(Uuid, String, String, DateTime<Utc>)>>>> {
    hrms_security::require(&user, "audit.view")?;
    let (page, per_page) = query.page.validated()?;
    let total: i64 =
        sqlx::query_scalar("SELECT count(*) FROM shared.audit_logs WHERE tenant_id = $1")
            .bind(user.tenant_id())
            .fetch_one(&db)
            .await
            .map_err(db_error)?;
    let rows: Vec<(Uuid, String, String, DateTime<Utc>)> = sqlx::query_as(
        r#"SELECT entity_id, action, entity_type, created_at FROM shared.audit_logs
           WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3"#,
    )
    .bind(user.tenant_id())
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(db_error)?;
    let _ = page;
    Ok(Json(ApiResponse {
        data: rows,
        meta: Some(serde_json::json!({ "total": total, "page": page, "per_page": per_page })),
    }))
}

/// Called by the employee service during onboarding with an internal token.
/// The tenant id is supplied by the caller service, not by an end user.
async fn internal_create_user(
    _auth: InternalAuth,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateUserRequest>,
) -> ApiResult<(StatusCode, Json<ApiResponse<serde_json::Value>>)> {
    let email = non_empty(&body.email, "email")?.to_lowercase();
    let full_name = non_empty(&body.full_name, "full_name")?;
    if !email.contains('@') || body.password.len() < 12 {
        return Err(ApiError::Validation(
            "valid email and 12+ character password required".into(),
        ));
    }
    let hash = hash_password(&body.password)?;
    let mut tx = db.begin().await.map_err(db_error)?;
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
    .map_err(db_error)?;

    for role in body.roles {
        let role_id: Option<Uuid> =
            sqlx::query_scalar("SELECT id FROM auth.roles WHERE name = $1 AND tenant_id IS NULL")
                .bind(role)
                .fetch_optional(&mut *tx)
                .await
                .map_err(db_error)?;
        if let Some(role_id) = role_id {
            sqlx::query("INSERT INTO auth.user_roles (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING")
                .bind(user_id)
                .bind(role_id)
                .execute(&mut *tx)
                .await
                .map_err(db_error)?;
        }
    }
    tx.commit().await.map_err(db_error)?;
    Ok((
        StatusCode::CREATED,
        Json(ApiResponse::new(serde_json::json!({ "user_id": user_id }))),
    ))
}

async fn register_failure(db: &Db, row: &UserRow, now: DateTime<Utc>) -> ApiResult<()> {
    let (attempts, locked_until) = policy::after_failure(row.failed_attempts, now);
    sqlx::query("UPDATE auth.users SET failed_attempts = $1, locked_until = $2 WHERE id = $3")
        .bind(attempts)
        .bind(locked_until)
        .bind(row.id)
        .execute(db)
        .await
        .map_err(db_error)?;
    write_audit(
        db,
        row.tenant_id,
        Some(row.id),
        "login.failed",
        "user",
        row.id,
        None,
    )
    .await;
    Ok(())
}

async fn write_audit(
    db: &Db,
    tenant_id: Uuid,
    actor: Option<Uuid>,
    action: &str,
    entity_type: &str,
    entity_id: Uuid,
    metadata: Option<serde_json::Value>,
) {
    if let Err(e) = sqlx::query(
        r#"INSERT INTO shared.audit_logs
           (tenant_id, actor_id, action, entity_type, entity_id, metadata)
           VALUES ($1, $2, $3, $4, $5, $6)"#,
    )
    .bind(tenant_id)
    .bind(actor)
    .bind(action)
    .bind(entity_type)
    .bind(entity_id)
    .bind(metadata.unwrap_or_else(|| serde_json::json!({})))
    .execute(db)
    .await
    {
        // Audit failure must never silently pass: surface it loudly in logs/metrics.
        tracing::error!(error = %e, action, "audit write failed");
    }
}

fn db_error(e: sqlx::Error) -> ApiError {
    tracing::error!(error = %e, "auth database error");
    ApiError::Internal
}
