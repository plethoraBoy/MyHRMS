mod access;
mod audit;
mod dto;
mod health;
mod internal;
mod session;

use axum::Router;
use axum::extract::Extension;
use axum::routing::{delete, get, patch, post};
use chrono::{DateTime, Utc};
use hrms_common::ApiResult;
use hrms_database::{Db, map_db_error};
use hrms_security::{InternalToken, JwtConfig};
use uuid::Uuid;

use dto::UserRow;

pub use dto::{AdminCreateUserRequest, AuditQuery, CreateUserRequest, LoginRequest, LoginResponse};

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
        .route(
            "/api/v1/auth/me",
            get(session::me).patch(session::update_me),
        )
        .route(
            "/api/v1/auth/change-password",
            post(session::change_password),
        )
        .route("/api/v1/auth/logout", post(session::logout))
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
        .route("/internal/users", post(internal::internal_create_user))
        .route(
            "/internal/users/{id}",
            axum::routing::delete(internal::internal_delete_user),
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
    let (attempts, locked_until) = crate::policy::after_failure(row.failed_attempts, now);
    sqlx::query(
        "UPDATE auth.users SET failed_attempts = $1, locked_until = $2 WHERE id = $3 AND tenant_id = $4",
    )
    .bind(attempts)
    .bind(locked_until)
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
