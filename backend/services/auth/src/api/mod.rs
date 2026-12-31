mod access;
mod audit;
mod dto;
mod health;
mod internal;
mod saml;
mod scim;
mod session;
mod sso;
mod sso_identity;

use axum::Router;
use axum::extract::Extension;
use axum::routing::{delete, get, patch, post};
use chrono::{DateTime, Utc};
use hrms_common::{ApiError, ApiResult};
use hrms_database::{Db, map_db_error};
use hrms_security::{InternalToken, JwtConfig};
use uuid::Uuid;

use dto::UserRow;

pub use dto::{
    AdminCreateUserRequest, AuditQuery, CreateUserRequest, LoginOutcome, LoginRequest,
    LoginResponse, MfaSetupRequiredResponse,
};
pub use scim::ScimToken;

pub fn router(db: Db, jwt: JwtConfig, internal_token: String) -> Router {
    let pools = hrms_database::TenantPools::new(db.clone(), 5);
    Router::new()
        .route("/healthz", get(health::healthz))
        .route("/health/live", get(health::healthz))
        .route("/readyz", get(health::readyz))
        .route("/health/ready", get(health::readyz))
        .route("/metrics", get(health::metrics))
        .route("/api/v1/auth/openapi.json", get(health::openapi_docs))
        .route("/api/v1/auth/login", post(session::login))
        .route("/api/v1/auth/refresh", post(session::refresh))
        .route("/api/v1/auth/sessions", get(session::list_sessions))
        .route(
            "/api/v1/auth/sessions/{id}",
            delete(session::revoke_session),
        )
        .route("/api/v1/sessions", get(session::list_sessions))
        .route("/api/v1/sessions/{id}", delete(session::revoke_session))
        .route(
            "/api/v1/auth/me",
            get(session::me).patch(session::update_me),
        )
        .route(
            "/api/v1/auth/change-password",
            post(session::change_password),
        )
        .route("/api/v1/auth/logout", post(session::logout))
        .route("/api/v1/auth/logout-all", post(session::logout_all))
        .route("/api/v1/auth/audit", get(audit::audit))
        .route(
            "/api/v1/auth/access/users",
            get(access::access_users).post(access::create_access_user),
        )
        .route(
            "/api/v1/auth/access/permissions",
            get(access::access_permissions),
        )
        .route(
            "/api/v1/auth/access/roles",
            get(access::access_roles).post(access::create_role),
        )
        .route(
            "/api/v1/auth/access/roles/{name}",
            patch(access::update_role).delete(access::delete_role),
        )
        .route(
            "/api/v1/auth/access/users/{id}/roles",
            post(access::grant_role),
        )
        .route(
            "/api/v1/auth/access/users/{id}/roles/{role}",
            delete(access::revoke_role),
        )
        .route("/api/v1/auth/access/invites", post(access::create_invite))
        .route(
            "/api/v1/auth/access/invites/accept",
            post(access::accept_invite),
        )
        .route(
            "/api/v1/auth/access/users/{id}/status",
            axum::routing::patch(access::set_user_status),
        )
        .route(
            "/api/v1/auth/access/users/{id}/sessions",
            axum::routing::delete(access::revoke_user_sessions),
        )
        .route(
            "/api/v1/auth/access/users/{id}/permissions",
            post(access::grant_permission),
        )
        .route(
            "/api/v1/auth/access/users/{id}/grant-all-permissions",
            post(access::grant_all_permissions),
        )
        .route(
            "/api/v1/auth/access/users/{id}/permissions/{code}",
            delete(access::revoke_permission),
        )
        .merge(crate::mfa::routes())
        .merge(sso::routes())
        .merge(saml::routes())
        .merge(scim::routes())
        .route("/internal/users", post(internal::internal_create_user))
        .route(
            "/internal/users/{id}",
            axum::routing::delete(internal::internal_delete_user),
        )
        .route(
            "/internal/users/{id}/token-version",
            axum::routing::get(internal::internal_token_version),
        )
        // Innermost layer: swaps Db for the authenticated tenant's pool after
        // the Extension layers below have inserted the master database.
        .layer(axum::middleware::from_fn(
            hrms_database::tenant_db_middleware,
        ))
        .layer(axum::extract::DefaultBodyLimit::max(2 * 1024 * 1024))
        .layer(axum::middleware::from_fn(hrms_common::request_log))
        .layer(axum::middleware::from_fn(hrms_common::request_timeout))
        .layer(Extension(db))
        .layer(Extension(jwt))
        .layer(Extension(InternalToken(internal_token)))
        .layer(Extension(pools))
}

/// Real client address, forwarded by the gateway. The gateway overwrites any
/// client-supplied value, so the last entry is the hop we trust.
fn client_ip(headers: &axum::http::HeaderMap) -> Option<std::net::IpAddr> {
    headers
        .get("x-forwarded-for")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(',').next_back())
        .map(str::trim)
        .and_then(|value| value.parse().ok())
}

/// Enforces a tenant's optional sign-in allowlist (`security.ip_allowlist` in
/// org.tenant_settings, addresses or CIDR ranges). Fails closed when the list
/// is set but the caller's address cannot be determined.
async fn enforce_ip_allowlist(
    db: &Db,
    tenant_id: Uuid,
    headers: &axum::http::HeaderMap,
) -> ApiResult<()> {
    let allowlist: Option<String> = sqlx::query_scalar(
        "SELECT value FROM org.tenant_settings WHERE tenant_id = $1 AND key = 'security.ip_allowlist'",
    )
    .bind(tenant_id)
    .fetch_optional(db)
    .await
    .map_err(map_db_error)?;
    let Some(allowlist) = allowlist.filter(|value| !value.trim().is_empty()) else {
        return Ok(());
    };
    match client_ip(headers) {
        Some(ip) if crate::policy::ip_allowed(ip, &allowlist) => Ok(()),
        Some(ip) => {
            tracing::warn!(%ip, %tenant_id, "sign-in blocked by the tenant IP allowlist");
            Err(ApiError::Forbidden)
        }
        None => {
            tracing::warn!(%tenant_id, "tenant IP allowlist is set but the client IP is unknown");
            Err(ApiError::Forbidden)
        }
    }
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
    .map_err(map_db_error)?;
    Ok(token)
}

async fn register_failure(db: &Db, row: &UserRow, now: DateTime<Utc>) -> ApiResult<()> {
    // Atomic increment: parallel failed attempts must each advance the
    // counter (writing snapshot+1 would let concurrent attempts converge
    // on one value and never reach the lockout threshold).
    sqlx::query(
        r#"UPDATE auth.users
           SET failed_attempts = failed_attempts + 1,
               locked_until = CASE WHEN failed_attempts + 1 >= $1 THEN $2 ELSE locked_until END
           WHERE id = $3 AND tenant_id = $4"#,
    )
    .bind(crate::policy::MAX_ATTEMPTS)
    .bind(now + chrono::Duration::minutes(crate::policy::LOCK_MINUTES))
    .bind(row.id)
    .bind(row.tenant_id)
    .execute(db)
    .await
    .map_err(map_db_error)?;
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
