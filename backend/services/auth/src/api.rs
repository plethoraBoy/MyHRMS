use axum::extract::{Extension, Path};
use axum::http::StatusCode;
use axum::routing::{delete, get, patch, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, PageRequest, non_empty};
use hrms_database::{Db, health};
use hrms_security::{
    AuthUser, InternalAuth, InternalToken, JwtConfig, hash_password, require, verify_password,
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
    pub refresh_token: String,
    pub token_type: &'static str,
    pub expires_in: i64,
    pub user_id: Uuid,
    pub tenant_id: Uuid,
    /// Workspace slug; the frontend uses it to distinguish the platform tenant.
    pub tenant_slug: String,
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

#[derive(Debug, Serialize, FromRow)]
struct AccessUserRow {
    id: Uuid,
    email: String,
    full_name: String,
    status: String,
    roles: Vec<String>,
    extra_permissions: Vec<String>,
}

#[derive(Debug, Serialize, FromRow)]
struct PermissionRow {
    code: String,
    description: String,
}

#[derive(Debug, Serialize, FromRow)]
struct RoleRow {
    name: String,
    permissions: Vec<String>,
    is_custom: bool,
}

#[derive(Debug, Deserialize)]
struct RoleBody {
    role: String,
}

#[derive(Debug, Deserialize)]
struct PermissionBody {
    code: String,
}

#[derive(Debug, Deserialize)]
struct RefreshRequest {
    refresh_token: String,
}

/// Opaque, single-use refresh token. The tenant id prefix lets the server find
/// the right tenant database without scanning every tenant; the random part is
/// the actual secret and only its SHA-256 hash is stored.
fn new_refresh_token(tenant_id: Uuid) -> String {
    format!(
        "{tenant_id}.{}{}",
        Uuid::new_v4().simple(),
        Uuid::new_v4().simple()
    )
}

fn refresh_hash(token: &str) -> String {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(token.as_bytes());
    hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

async fn issue_refresh(db: &Db, tenant_id: Uuid, user_id: Uuid) -> ApiResult<String> {
    let token = new_refresh_token(tenant_id);
    sqlx::query(
        "INSERT INTO auth.refresh_tokens (user_id, token_hash, expires_at)
         VALUES ($1, $2, now() + interval '30 days')",
    )
    .bind(user_id)
    .bind(refresh_hash(&token))
    .execute(db)
    .await
    .map_err(db_error)?;
    Ok(token)
}

#[derive(Debug, Deserialize)]
pub struct AdminCreateUserRequest {
    pub email: String,
    pub full_name: String,
    pub password: String,
    #[serde(default)]
    pub roles: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct CreateRoleRequest {
    name: String,
    #[serde(default)]
    permissions: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct UpdateRoleRequest {
    #[serde(default)]
    permissions: Vec<String>,
}

pub fn router(db: Db, jwt: JwtConfig, internal_token: String) -> Router {
    Router::new()
        .route("/healthz", get(healthz))
        .route("/health/live", get(healthz))
        .route("/readyz", get(readyz))
        .route("/health/ready", get(readyz))
        .route("/metrics", get(metrics))
        .route("/api/v1/auth/openapi.json", get(openapi_docs))
        .route("/api/v1/auth/login", post(login))
        .route("/api/v1/auth/refresh", post(refresh))
        .route("/api/v1/auth/sessions", get(list_sessions))
        .route("/api/v1/auth/sessions/{id}", delete(revoke_session))
        .route("/api/v1/auth/me", get(me))
        .route("/api/v1/auth/logout", post(logout))
        .route("/api/v1/auth/audit", get(audit))
        .route(
            "/api/v1/auth/access/users",
            get(access_users).post(create_access_user),
        )
        .route("/api/v1/auth/access/permissions", get(access_permissions))
        .route(
            "/api/v1/auth/access/roles",
            get(access_roles).post(create_role),
        )
        .route(
            "/api/v1/auth/access/roles/{name}",
            patch(update_role).delete(delete_role),
        )
        .route("/api/v1/auth/access/users/{id}/roles", post(grant_role))
        .route(
            "/api/v1/auth/access/users/{id}/roles/{role}",
            delete(revoke_role),
        )
        .route(
            "/api/v1/auth/access/users/{id}/permissions",
            post(grant_permission),
        )
        .route(
            "/api/v1/auth/access/users/{id}/grant-all-permissions",
            post(grant_all_permissions),
        )
        .route(
            "/api/v1/auth/access/users/{id}/permissions/{code}",
            delete(revoke_permission),
        )
        .merge(crate::mfa::routes())
        .route("/internal/users", post(internal_create_user))
        // Innermost layer: swaps Db for the authenticated tenant's pool after
        // the Extension layers below have inserted the master database.
        .layer(axum::middleware::from_fn(
            hrms_database::tenant_db_middleware,
        ))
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

/// Prometheus-style pool/database metrics for observability dashboards.
async fn metrics(Extension(db): Extension<Db>) -> String {
    let size = db.size();
    let idle = db.num_idle();
    format!(
        "# TYPE hrms_db_pool_connections gauge\nhrms_db_pool_connections {size}\n# TYPE hrms_db_pool_idle gauge\nhrms_db_pool_idle {idle}\n"
    )
}

async fn openapi_docs() -> Json<serde_json::Value> {
    crate::openapi::handle(crate::openapi::spec(
        "auth",
        env!("CARGO_PKG_VERSION"),
        &[
            "/api/v1/auth/login",
            "/api/v1/auth/refresh",
            "/api/v1/auth/logout",
            "/api/v1/auth/me",
            "/api/v1/auth/sessions",
            "/api/v1/auth/sessions/{id}",
            "/api/v1/auth/audit",
            "/api/v1/auth/access/users",
            "/api/v1/auth/access/roles",
            "/api/v1/auth/access/permissions",
            "/api/v1/auth/access/users/{id}/roles",
            "/api/v1/auth/access/users/{id}/roles/{role}",
            "/api/v1/auth/access/users/{id}/permissions",
            "/api/v1/auth/access/users/{id}/permissions/{code}",
            "/api/v1/auth/access/users/{id}/grant-all-permissions",
            "/api/v1/auth/access/roles/{name}",
            "/api/v1/auth/mfa/status",
            "/api/v1/auth/mfa/enroll",
            "/api/v1/auth/mfa/activate",
            "/api/v1/auth/mfa/disable",
        ],
    ))
    .await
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

    // The tenant registry lives in the master database; the user record lives
    // in that tenant's database. Never select the database from request input.
    let tenant_id: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM org.tenants WHERE slug = $1 AND status = 'active'")
            .bind(&tenant_slug)
            .fetch_optional(&db)
            .await
            .map_err(db_error)?;
    let login_db = match tenant_id {
        Some(id) => hrms_database::pool_for_tenant(&db, id, 5).await?,
        None => db.clone(),
    };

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
    .fetch_optional(&login_db)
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
        register_failure(&login_db, &row, now).await?;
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
                sqlx::query(
                    "UPDATE auth.users SET mfa_recovery_codes = $1 WHERE id = $2 AND tenant_id = $3",
                )
                .bind(&stored)
                .bind(row.id)
                .bind(row.tenant_id)
                .execute(&login_db)
                .await
                .map_err(db_error)?;
                true
            } else {
                false
            }
        };
        if !(totp_ok || recovery_ok) {
            register_failure(&login_db, &row, now).await?;
            return Err(ApiError::Unauthorized);
        }
    }

    sqlx::query(
        "UPDATE auth.users SET failed_attempts = 0, locked_until = NULL WHERE id = $1 AND tenant_id = $2",
    )
    .bind(row.id)
    .bind(row.tenant_id)
    .execute(&login_db)
    .await
    .map_err(db_error)?;

    let roles: Vec<String> = sqlx::query_scalar(
        r#"SELECT r.name FROM auth.roles r
           JOIN auth.user_roles ur ON ur.role_id = r.id
           WHERE ur.user_id = $1"#,
    )
    .bind(row.id)
    .fetch_all(&login_db)
    .await
    .map_err(db_error)?;

    let permissions: Vec<String> =
        sqlx::query_scalar("SELECT * FROM auth.effective_permissions($1)")
            .bind(row.id)
            .fetch_all(&login_db)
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
        &login_db,
        row.tenant_id,
        Some(row.id),
        "login.success",
        "user",
        row.id,
        None,
    )
    .await;

    let refresh_token = issue_refresh(&login_db, row.tenant_id, row.id).await?;

    Ok(Json(ApiResponse::new(LoginResponse {
        access_token: token,
        refresh_token,
        token_type: "Bearer",
        expires_in,
        user_id: row.id,
        tenant_id: row.tenant_id,
        tenant_slug,
        email: row.email,
        full_name: row.full_name,
        roles,
        permissions,
    })))
}

/// Exchanges a single-use refresh token for a new access + refresh pair.
/// Reusing an already-rotated token revokes the whole token family.
async fn refresh(
    Extension(db): Extension<Db>,
    Extension(jwt): Extension<JwtConfig>,
    Json(body): Json<RefreshRequest>,
) -> ApiResult<Json<ApiResponse<LoginResponse>>> {
    let (tenant_part, _) = body
        .refresh_token
        .split_once('.')
        .ok_or(ApiError::Unauthorized)?;
    let tenant_id: Uuid = tenant_part.parse().map_err(|_| ApiError::Unauthorized)?;
    let tenant_db = hrms_database::pool_for_tenant(&db, tenant_id, 5).await?;
    let hash = refresh_hash(&body.refresh_token);

    let mut tx = tenant_db.begin().await.map_err(db_error)?;
    let found: Option<(Uuid, Uuid, bool)> = sqlx::query_as(
        r#"SELECT id, user_id, revoked_at IS NOT NULL
           FROM auth.refresh_tokens
           WHERE token_hash = $1 AND expires_at > now()
           FOR UPDATE"#,
    )
    .bind(&hash)
    .fetch_optional(&mut *tx)
    .await
    .map_err(db_error)?;
    let Some((token_id, user_id, revoked)) = found else {
        tx.rollback().await.ok();
        return Err(ApiError::Unauthorized);
    };
    if revoked {
        sqlx::query(
            "UPDATE auth.refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL",
        )
        .bind(user_id)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
        tx.commit().await.ok();
        return Err(ApiError::Unauthorized);
    }
    let row = sqlx::query_as::<_, UserRow>(
        r#"SELECT id, tenant_id, email, full_name, password_hash, status,
                  failed_attempts, locked_until, mfa_enabled, mfa_secret, mfa_recovery_codes
           FROM auth.users WHERE id = $1"#,
    )
    .bind(user_id)
    .fetch_one(&mut *tx)
    .await
    .map_err(db_error)?;
    if row.status != "active" {
        tx.rollback().await.ok();
        return Err(ApiError::Forbidden);
    }
    let roles: Vec<String> = sqlx::query_scalar(
        r#"SELECT r.name FROM auth.roles r
           JOIN auth.user_roles ur ON ur.role_id = r.id
           WHERE ur.user_id = $1"#,
    )
    .bind(user_id)
    .fetch_all(&mut *tx)
    .await
    .map_err(db_error)?;
    let permissions: Vec<String> =
        sqlx::query_scalar("SELECT * FROM auth.effective_permissions($1)")
            .bind(user_id)
            .fetch_all(&mut *tx)
            .await
            .map_err(db_error)?;
    let new_refresh = new_refresh_token(tenant_id);
    let new_id: Uuid = sqlx::query_scalar(
        "INSERT INTO auth.refresh_tokens (user_id, token_hash, expires_at)
         VALUES ($1, $2, now() + interval '30 days') RETURNING id",
    )
    .bind(user_id)
    .bind(refresh_hash(&new_refresh))
    .fetch_one(&mut *tx)
    .await
    .map_err(db_error)?;
    sqlx::query(
        "UPDATE auth.refresh_tokens SET revoked_at = now(), replaced_by = $2 WHERE id = $1",
    )
    .bind(token_id)
    .bind(new_id)
    .execute(&mut *tx)
    .await
    .map_err(db_error)?;
    let tenant_slug: String = sqlx::query_scalar("SELECT slug FROM org.tenants WHERE id = $1")
        .bind(tenant_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;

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
    Ok(Json(ApiResponse::new(LoginResponse {
        access_token: token,
        refresh_token: new_refresh,
        token_type: "Bearer",
        expires_in,
        user_id: row.id,
        tenant_id: row.tenant_id,
        tenant_slug,
        email: row.email,
        full_name: row.full_name,
        roles,
        permissions,
    })))
}

#[derive(Serialize, FromRow)]
struct SessionRow {
    id: Uuid,
    created_at: DateTime<Utc>,
    expires_at: DateTime<Utc>,
    revoked_at: Option<DateTime<Utc>>,
}

async fn list_sessions(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<SessionRow>>>> {
    let rows = sqlx::query_as::<_, SessionRow>(
        "SELECT id, created_at, expires_at, revoked_at FROM auth.refresh_tokens
         WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100",
    )
    .bind(user.user_id())
    .fetch_all(&db)
    .await
    .map_err(db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn revoke_session(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    let affected = sqlx::query(
        "UPDATE auth.refresh_tokens SET revoked_at = now()
         WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL",
    )
    .bind(id)
    .bind(user.user_id())
    .execute(&db)
    .await
    .map_err(db_error)?
    .rows_affected();
    if affected == 0 {
        return Err(ApiError::NotFound);
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn me(user: AuthUser) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    Ok(Json(ApiResponse::new(serde_json::json!({
        "user_id": user.user_id(),
        "tenant_id": user.tenant_id(),
        "roles": user.0.roles,
        "permissions": user.0.perms,
    }))))
}

async fn logout(user: AuthUser, Extension(db): Extension<Db>) -> ApiResult<StatusCode> {
    // The access token stays valid until expiry (stateless JWT), but the
    // refresh token family is revoked so the session cannot be renewed.
    sqlx::query(
        "UPDATE auth.refresh_tokens SET revoked_at = now()
         WHERE user_id = $1 AND revoked_at IS NULL",
    )
    .bind(user.user_id())
    .execute(&db)
    .await
    .map_err(db_error)?;
    tracing::info!(user_id = %user.user_id(), "logout");
    Ok(StatusCode::NO_CONTENT)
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
    // The account is created in the target tenant's database.
    let db = hrms_database::pool_for_tenant(&db, body.tenant_id, 5).await?;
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
    sqlx::query(
        "UPDATE auth.users SET failed_attempts = $1, locked_until = $2 WHERE id = $3 AND tenant_id = $4",
    )
    .bind(attempts)
    .bind(locked_until)
    .bind(row.id)
    .bind(row.tenant_id)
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

// --------------------------------------------------------------- access control

async fn ensure_tenant_user(db: &Db, tenant: Uuid, id: Uuid) -> ApiResult<()> {
    let found: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM auth.users WHERE id = $1 AND tenant_id = $2")
            .bind(id)
            .bind(tenant)
            .fetch_optional(db)
            .await
            .map_err(db_error)?;
    found.map(|_| ()).ok_or(ApiError::NotFound)
}

async fn access_users(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<AccessUserRow>>>> {
    require(&user, "auth.access.manage")?;
    let rows = sqlx::query_as::<_, AccessUserRow>(
        r#"SELECT u.id, u.email, u.full_name, u.status,
                  ARRAY(SELECT r.name FROM auth.user_roles ur
                        JOIN auth.roles r ON r.id = ur.role_id
                        WHERE ur.user_id = u.id ORDER BY r.name) AS roles,
                  ARRAY(SELECT up.permission_code FROM auth.user_permissions up
                        WHERE up.user_id = u.id ORDER BY up.permission_code) AS extra_permissions
           FROM auth.users u
           WHERE u.tenant_id = $1
           ORDER BY u.full_name, u.email"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn access_permissions(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<PermissionRow>>>> {
    require(&user, "auth.access.manage")?;
    let rows = sqlx::query_as::<_, PermissionRow>(
        "SELECT code, description FROM auth.permissions WHERE code <> '*' ORDER BY code",
    )
    .fetch_all(&db)
    .await
    .map_err(db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn access_roles(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<RoleRow>>>> {
    require(&user, "auth.access.manage")?;
    let rows = sqlx::query_as::<_, RoleRow>(
        r#"SELECT r.name,
                  ARRAY(SELECT rp.permission_code FROM auth.role_permissions rp
                        WHERE rp.role_id = r.id ORDER BY rp.permission_code) AS permissions,
                  (r.tenant_id IS NOT NULL) AS is_custom
           FROM auth.roles r
           WHERE r.tenant_id IS NULL OR r.tenant_id = $1
           ORDER BY (r.tenant_id IS NOT NULL), r.name"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn grant_role(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<RoleBody>,
) -> ApiResult<StatusCode> {
    require(&user, "auth.access.manage")?;
    ensure_tenant_user(&db, user.tenant_id(), id).await?;
    let role = non_empty(&body.role, "role")?;
    let role_id: Uuid = sqlx::query_scalar(
        "SELECT id FROM auth.roles WHERE name = $1 AND (tenant_id IS NULL OR tenant_id = $2)",
    )
    .bind(&role)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(db_error)?
    .ok_or_else(|| ApiError::Validation("unknown role".into()))?;
    // Only a super admin may mint another super admin.
    if role == "super_admin" && !user.has_role("super_admin") {
        return Err(ApiError::Forbidden);
    }
    sqlx::query(
        "INSERT INTO auth.user_roles (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
    )
    .bind(id)
    .bind(role_id)
    .execute(&db)
    .await
    .map_err(db_error)?;
    write_audit(
        &db,
        user.tenant_id(),
        Some(user.user_id()),
        "access.role_granted",
        "user",
        id,
        Some(serde_json::json!({ "role": role })),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

async fn revoke_role(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path((id, role)): Path<(Uuid, String)>,
) -> ApiResult<StatusCode> {
    require(&user, "auth.access.manage")?;
    ensure_tenant_user(&db, user.tenant_id(), id).await?;
    if role == "super_admin" && !user.has_role("super_admin") {
        return Err(ApiError::Forbidden);
    }
    if id == user.user_id() {
        let held: i64 =
            sqlx::query_scalar("SELECT count(*) FROM auth.user_roles WHERE user_id = $1")
                .bind(id)
                .fetch_one(&db)
                .await
                .map_err(db_error)?;
        if held <= 1 {
            return Err(ApiError::Conflict(
                "you cannot remove your own last role".into(),
            ));
        }
    }
    let result = sqlx::query(
        r#"DELETE FROM auth.user_roles ur
           USING auth.roles r
           WHERE ur.role_id = r.id AND ur.user_id = $1
             AND r.name = $2 AND (r.tenant_id IS NULL OR r.tenant_id = $3)"#,
    )
    .bind(id)
    .bind(&role)
    .bind(user.tenant_id())
    .execute(&db)
    .await
    .map_err(db_error)?;
    if result.rows_affected() == 0 {
        return Err(ApiError::NotFound);
    }
    write_audit(
        &db,
        user.tenant_id(),
        Some(user.user_id()),
        "access.role_revoked",
        "user",
        id,
        Some(serde_json::json!({ "role": role })),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

async fn grant_permission(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<PermissionBody>,
) -> ApiResult<StatusCode> {
    require(&user, "auth.access.manage")?;
    ensure_tenant_user(&db, user.tenant_id(), id).await?;
    let code = non_empty(&body.code, "code")?;
    if code == "*" {
        return Err(ApiError::Validation(
            "the wildcard permission cannot be granted directly".into(),
        ));
    }
    let known: Option<String> =
        sqlx::query_scalar("SELECT code FROM auth.permissions WHERE code = $1")
            .bind(&code)
            .fetch_optional(&db)
            .await
            .map_err(db_error)?;
    if known.is_none() {
        return Err(ApiError::Validation("unknown permission".into()));
    }
    sqlx::query(
        r#"INSERT INTO auth.user_permissions (user_id, permission_code, granted_by)
           VALUES ($1, $2, $3) ON CONFLICT DO NOTHING"#,
    )
    .bind(id)
    .bind(&code)
    .bind(user.user_id())
    .execute(&db)
    .await
    .map_err(db_error)?;
    write_audit(
        &db,
        user.tenant_id(),
        Some(user.user_id()),
        "access.permission_granted",
        "user",
        id,
        Some(serde_json::json!({ "permission": code })),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

async fn revoke_permission(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path((id, code)): Path<(Uuid, String)>,
) -> ApiResult<StatusCode> {
    require(&user, "auth.access.manage")?;
    ensure_tenant_user(&db, user.tenant_id(), id).await?;
    let result = sqlx::query(
        "DELETE FROM auth.user_permissions WHERE user_id = $1 AND permission_code = $2",
    )
    .bind(id)
    .bind(&code)
    .execute(&db)
    .await
    .map_err(db_error)?;
    if result.rows_affected() == 0 {
        return Err(ApiError::NotFound);
    }
    write_audit(
        &db,
        user.tenant_id(),
        Some(user.user_id()),
        "access.permission_revoked",
        "user",
        id,
        Some(serde_json::json!({ "permission": code })),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

async fn grant_all_permissions(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    require(&user, "auth.access.manage")?;
    ensure_tenant_user(&db, user.tenant_id(), id).await?;
    sqlx::query(
        r#"INSERT INTO auth.user_permissions (user_id, permission_code, granted_by)
           SELECT $1, p.code, $2 FROM auth.permissions p
           WHERE p.code <> '*'
           ON CONFLICT DO NOTHING"#,
    )
    .bind(id)
    .bind(user.user_id())
    .execute(&db)
    .await
    .map_err(db_error)?;
    write_audit(
        &db,
        user.tenant_id(),
        Some(user.user_id()),
        "access.permission_granted_all",
        "user",
        id,
        None,
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

async fn create_access_user(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<AdminCreateUserRequest>,
) -> ApiResult<(StatusCode, Json<ApiResponse<serde_json::Value>>)> {
    require(&user, "auth.access.manage")?;
    let email = non_empty(&body.email, "email")?.to_lowercase();
    let full_name = non_empty(&body.full_name, "full_name")?;
    if !email.contains('@') || body.password.len() < 12 {
        return Err(ApiError::Validation(
            "valid email and 12+ character password required".into(),
        ));
    }
    if body.roles.iter().any(|r| r == "super_admin") && !user.has_role("super_admin") {
        return Err(ApiError::Forbidden);
    }
    let hash = hash_password(&body.password)?;
    let mut tx = db.begin().await.map_err(db_error)?;
    let user_id: Uuid = sqlx::query_scalar(
        r#"INSERT INTO auth.users (tenant_id, email, full_name, password_hash)
           VALUES ($1, $2, $3, $4) RETURNING id"#,
    )
    .bind(user.tenant_id())
    .bind(&email)
    .bind(&full_name)
    .bind(hash)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db_err) if db_err.constraint() == Some("users_tenant_email_idx") => {
            ApiError::Conflict("a user with this email already exists".into())
        }
        _ => db_error(e),
    })?;

    for role in &body.roles {
        let role_id: Option<Uuid> = sqlx::query_scalar(
            "SELECT id FROM auth.roles WHERE name = $1 AND (tenant_id IS NULL OR tenant_id = $2)",
        )
        .bind(role)
        .bind(user.tenant_id())
        .fetch_optional(&mut *tx)
        .await
        .map_err(db_error)?;
        let role_id =
            role_id.ok_or_else(|| ApiError::Validation(format!("unknown role: {role}")))?;
        sqlx::query(
            "INSERT INTO auth.user_roles (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        )
        .bind(user_id)
        .bind(role_id)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    }
    tx.commit().await.map_err(db_error)?;
    write_audit(
        &db,
        user.tenant_id(),
        Some(user.user_id()),
        "access.user_created",
        "user",
        user_id,
        Some(serde_json::json!({ "email": email, "roles": body.roles })),
    )
    .await;
    Ok((
        StatusCode::CREATED,
        Json(ApiResponse::new(serde_json::json!({ "id": user_id }))),
    ))
}

async fn create_role(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateRoleRequest>,
) -> ApiResult<(StatusCode, Json<ApiResponse<serde_json::Value>>)> {
    require(&user, "auth.access.manage")?;
    let name = non_empty(&body.name, "name")?
        .to_lowercase()
        .replace(' ', "_");
    if name.is_empty() || name == "super_admin" {
        return Err(ApiError::Validation("invalid role name".into()));
    }
    let exists: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM auth.roles WHERE name = $1 AND tenant_id IS NULL")
            .bind(&name)
            .fetch_optional(&db)
            .await
            .map_err(db_error)?;
    if exists.is_some() {
        return Err(ApiError::Conflict(
            "a platform role with this name already exists".into(),
        ));
    }
    for code in &body.permissions {
        if code == "*" {
            return Err(ApiError::Validation(
                "wildcard permission is not assignable".into(),
            ));
        }
        let known: Option<String> =
            sqlx::query_scalar("SELECT code FROM auth.permissions WHERE code = $1")
                .bind(code)
                .fetch_optional(&db)
                .await
                .map_err(db_error)?;
        if known.is_none() {
            return Err(ApiError::Validation(format!("unknown permission: {code}")));
        }
    }
    let mut tx = db.begin().await.map_err(db_error)?;
    let role_id: Uuid =
        sqlx::query_scalar("INSERT INTO auth.roles (tenant_id, name) VALUES ($1, $2) RETURNING id")
            .bind(user.tenant_id())
            .bind(&name)
            .fetch_one(&mut *tx)
            .await
            .map_err(|e| match &e {
                sqlx::Error::Database(db_err)
                    if db_err.constraint() == Some("roles_tenant_id_name_key") =>
                {
                    ApiError::Conflict("a role with this name already exists".into())
                }
                _ => db_error(e),
            })?;
    for code in &body.permissions {
        sqlx::query(
            "INSERT INTO auth.role_permissions (role_id, permission_code) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        )
        .bind(role_id)
        .bind(code)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    }
    tx.commit().await.map_err(db_error)?;
    write_audit(
        &db,
        user.tenant_id(),
        Some(user.user_id()),
        "access.role_created",
        "role",
        role_id,
        Some(serde_json::json!({ "name": name, "permissions": body.permissions })),
    )
    .await;
    Ok((
        StatusCode::CREATED,
        Json(ApiResponse::new(
            serde_json::json!({ "id": role_id, "name": name }),
        )),
    ))
}

async fn update_role(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(name): Path<String>,
    Json(body): Json<UpdateRoleRequest>,
) -> ApiResult<StatusCode> {
    require(&user, "auth.access.manage")?;
    let role_id: Uuid =
        sqlx::query_scalar("SELECT id FROM auth.roles WHERE name = $1 AND tenant_id = $2")
            .bind(&name)
            .bind(user.tenant_id())
            .fetch_optional(&db)
            .await
            .map_err(db_error)?
            .ok_or(ApiError::NotFound)?;
    for code in &body.permissions {
        if code == "*" {
            return Err(ApiError::Validation(
                "wildcard permission is not assignable".into(),
            ));
        }
        let known: Option<String> =
            sqlx::query_scalar("SELECT code FROM auth.permissions WHERE code = $1")
                .bind(code)
                .fetch_optional(&db)
                .await
                .map_err(db_error)?;
        if known.is_none() {
            return Err(ApiError::Validation(format!("unknown permission: {code}")));
        }
    }
    let mut tx = db.begin().await.map_err(db_error)?;
    sqlx::query("DELETE FROM auth.role_permissions WHERE role_id = $1")
        .bind(role_id)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    for code in &body.permissions {
        sqlx::query(
            "INSERT INTO auth.role_permissions (role_id, permission_code) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        )
        .bind(role_id)
        .bind(code)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    }
    tx.commit().await.map_err(db_error)?;
    write_audit(
        &db,
        user.tenant_id(),
        Some(user.user_id()),
        "access.role_updated",
        "role",
        role_id,
        Some(serde_json::json!({ "name": name, "permissions": body.permissions })),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

async fn delete_role(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(name): Path<String>,
) -> ApiResult<StatusCode> {
    require(&user, "auth.access.manage")?;
    let role_id: Uuid =
        sqlx::query_scalar("SELECT id FROM auth.roles WHERE name = $1 AND tenant_id = $2")
            .bind(&name)
            .bind(user.tenant_id())
            .fetch_optional(&db)
            .await
            .map_err(db_error)?
            .ok_or(ApiError::NotFound)?;
    let in_use: i64 = sqlx::query_scalar("SELECT count(*) FROM auth.user_roles WHERE role_id = $1")
        .bind(role_id)
        .fetch_one(&db)
        .await
        .map_err(db_error)?;
    if in_use > 0 {
        return Err(ApiError::Conflict(
            "role is assigned to users; remove it from users first".into(),
        ));
    }
    sqlx::query("DELETE FROM auth.roles WHERE id = $1 AND tenant_id = $2")
        .bind(role_id)
        .bind(user.tenant_id())
        .execute(&db)
        .await
        .map_err(db_error)?;
    write_audit(
        &db,
        user.tenant_id(),
        Some(user.user_id()),
        "access.role_deleted",
        "role",
        role_id,
        Some(serde_json::json!({ "name": name })),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

fn db_error(e: sqlx::Error) -> ApiError {
    tracing::error!(error = %e, "auth database error");
    ApiError::Internal
}
