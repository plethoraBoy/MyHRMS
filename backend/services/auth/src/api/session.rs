use axum::Json;
use axum::extract::{Extension, Path};
use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, JwtConfig, hash_password, verify_password};
use uuid::Uuid;

use super::dto::{
    ChangePasswordRequest, LoginOutcome, LoginRequest, LoginResponse, MfaSetupRequiredResponse,
    RefreshRequest, SessionRow, UpdateMeRequest, UserRow,
};
use super::{issue_refresh, new_refresh_token, refresh_hash, register_failure, write_audit};
use crate::policy;

/// Real Argon2id hash of a throwaway value, computed once: burns the same CPU
/// as a real check when the email does not exist, so timing reveals nothing.
fn dummy_hash() -> &'static str {
    static DUMMY: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    DUMMY.get_or_init(|| hash_password("timing-equalizer").unwrap_or_default())
}

pub(super) async fn login(
    Extension(db): Extension<Db>,
    Extension(jwt): Extension<JwtConfig>,
    headers: axum::http::HeaderMap,
    Json(body): Json<LoginRequest>,
) -> ApiResult<Json<ApiResponse<LoginOutcome>>> {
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
            .map_err(map_db_error)?;
    let login_db = match tenant_id {
        Some(id) => hrms_database::pool_for_tenant(&db, id, 5).await?,
        None => db.clone(),
    };
    if let Some(id) = tenant_id {
        super::enforce_ip_allowlist(&login_db, id, &headers).await?;
    }

    let row = sqlx::query_as::<_, UserRow>(
        r#"SELECT u.id, u.tenant_id, u.email, u.full_name, u.password_hash,
                  u.status, u.locked_until,
                  u.mfa_enabled, u.mfa_secret, u.mfa_recovery_codes,
                  u.token_version
           FROM auth.users u
           JOIN org.tenants t ON t.id = u.tenant_id
           WHERE t.slug = $1 AND lower(u.email) = lower($2)"#,
    )
    .bind(&tenant_slug)
    .bind(&email)
    .fetch_optional(&login_db)
    .await
    .map_err(map_db_error)?;

    let Some(row) = row else {
        // Equalize timing with the real path so a missing email is not faster.
        let _ = verify_password(&body.password, dummy_hash());
        return Err(ApiError::Unauthorized);
    };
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
                // Compare-and-set on the old set: a concurrent login with the
                // same code must not also succeed.
                let updated = sqlx::query(
                    "UPDATE auth.users SET mfa_recovery_codes = $1 WHERE id = $2 AND tenant_id = $3 AND mfa_recovery_codes = $4",
                )
                .bind(&stored)
                .bind(row.id)
                .bind(row.tenant_id)
                .bind(&row.mfa_recovery_codes)
                .execute(&login_db)
                .await
                .map_err(map_db_error)?;
                updated.rows_affected() == 1
            } else {
                false
            }
        };
        if !(totp_ok || recovery_ok) {
            register_failure(&login_db, &row, now).await?;
            return Err(ApiError::Unauthorized);
        }
    }

    // Mandatory MFA for platform administrators (platform tenant only,
    // PLATFORM_TENANT_SLUG) and, when that policy is on, tenant
    // administrators. A successful password login without an
    // enrolled second factor must not mint a session: the administrator gets a
    // short-lived setup token that only the MFA enroll/activate endpoints
    // accept. No second factor is demanded to enroll - that would lock them
    // out of the very flow that fixes the situation. An admin who already has
    // MFA passed the challenge above and continues normally.
    let platform_slug = std::env::var("PLATFORM_TENANT_SLUG").unwrap_or_else(|_| "platform".into());
    // Tenant administrators are gated the same way when their policy is on:
    // only holders of an administrator role in this tenant, never ordinary
    // employees. The role lookup runs only when the policy is on.
    let is_tenant_admin = !row.mfa_enabled
        && tenant_slug != platform_slug
        && policy::require_mfa_for_tenant_admins(&db).await?
        && sqlx::query_scalar::<_, bool>(
            r#"SELECT EXISTS(SELECT 1 FROM auth.user_roles ur
               JOIN auth.roles r ON r.id = ur.role_id
               WHERE ur.user_id = $1 AND r.name IN ('tenant_admin', 'super_admin'))"#,
        )
        .bind(row.id)
        .fetch_one(&login_db)
        .await
        .map_err(map_db_error)?;
    if !row.mfa_enabled
        && ((tenant_slug == platform_slug && policy::require_mfa_for_platform_admins(&db).await?)
            || is_tenant_admin)
    {
        // The password was correct: clear any earlier failure streak, then
        // hand out only the enroll-only token.
        sqlx::query(
            "UPDATE auth.users SET failed_attempts = 0, locked_until = NULL WHERE id = $1 AND tenant_id = $2",
        )
        .bind(row.id)
        .bind(row.tenant_id)
        .execute(&login_db)
        .await
        .map_err(map_db_error)?;
        write_audit(
            &login_db,
            row.tenant_id,
            Some(row.id),
            "login.mfa_setup_required",
            "user",
            row.id,
            None,
        )
        .await;
        let (mfa_setup_token, expires_in) =
            crate::mfa::issue_setup_token(&jwt, row.id, row.tenant_id)?;
        return Ok(Json(ApiResponse::new(LoginOutcome::MfaSetupRequired(
            MfaSetupRequiredResponse {
                mfa_setup_required: true,
                mfa_setup_token,
                token_type: "Bearer",
                expires_in,
                user_id: row.id,
                tenant_id: row.tenant_id,
                tenant_slug,
                email: row.email,
                full_name: row.full_name,
            },
        ))));
    }

    sqlx::query(
        "UPDATE auth.users SET failed_attempts = 0, locked_until = NULL WHERE id = $1 AND tenant_id = $2",
    )
    .bind(row.id)
    .bind(row.tenant_id)
    .execute(&login_db)
    .await
    .map_err(map_db_error)?;

    let response = complete_login(&login_db, &jwt, &tenant_slug, row.id).await?;
    Ok(Json(ApiResponse::new(LoginOutcome::Session(response))))
}

/// Issues the session for an already-authenticated user: access token,
/// refresh token, audit entry. Shared by password login and SSO.
pub(super) async fn complete_login(
    login_db: &Db,
    jwt: &JwtConfig,
    tenant_slug: &str,
    user_id: Uuid,
) -> ApiResult<LoginResponse> {
    let (tenant_id, email, full_name, token_version): (Uuid, String, String, i32) = sqlx::query_as(
        "SELECT tenant_id, email, full_name, token_version FROM auth.users WHERE id = $1",
    )
    .bind(user_id)
    .fetch_one(login_db)
    .await
    .map_err(map_db_error)?;
    let roles: Vec<String> = sqlx::query_scalar(
        r#"SELECT r.name FROM auth.roles r
           JOIN auth.user_roles ur ON ur.role_id = r.id
           WHERE ur.user_id = $1"#,
    )
    .bind(user_id)
    .fetch_all(login_db)
    .await
    .map_err(map_db_error)?;

    let permissions: Vec<String> =
        sqlx::query_scalar("SELECT * FROM auth.effective_permissions($1)")
            .bind(user_id)
            .fetch_all(login_db)
            .await
            .map_err(map_db_error)?;

    // Access tokens remain stateless until TTL; revocation is enforced by
    // refresh-token revocation + token_version bumps (password change/logout-all).
    let expires_in: i64 = std::env::var("ACCESS_TOKEN_TTL_SECONDS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(900);
    let token = hrms_security::issue(
        jwt,
        user_id,
        tenant_id,
        roles.clone(),
        permissions.clone(),
        token_version,
        expires_in,
    )?;
    write_audit(
        login_db,
        tenant_id,
        Some(user_id),
        "login.success",
        "user",
        user_id,
        None,
    )
    .await;

    let refresh_token = issue_refresh(login_db, tenant_id, user_id).await?;

    Ok(LoginResponse {
        access_token: token,
        refresh_token,
        token_type: "Bearer",
        expires_in,
        user_id,
        tenant_id,
        tenant_slug: tenant_slug.to_owned(),
        email,
        full_name,
        roles,
        permissions,
    })
}

/// Exchanges a single-use refresh token for a new access + refresh pair.
/// Reusing an already-rotated token revokes the whole token family.
/// Refresh-token lookup row; named to keep clippy::type_complexity quiet.
type RefreshTokenRow = (Uuid, Uuid, bool, Option<Uuid>, DateTime<Utc>);

pub(super) async fn refresh(
    Extension(db): Extension<Db>,
    Extension(jwt): Extension<JwtConfig>,
    headers: axum::http::HeaderMap,
    Json(body): Json<RefreshRequest>,
) -> ApiResult<Json<ApiResponse<LoginResponse>>> {
    let (tenant_part, _) = body
        .refresh_token
        .split_once('.')
        .ok_or(ApiError::Unauthorized)?;
    let tenant_id: Uuid = tenant_part.parse().map_err(|_| ApiError::Unauthorized)?;
    let tenant_active: bool =
        sqlx::query_scalar("SELECT status = 'active' FROM org.tenants WHERE id = $1")
            .bind(tenant_id)
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?
            .unwrap_or(false);
    if !tenant_active {
        return Err(ApiError::Unauthorized);
    }
    let tenant_db = hrms_database::pool_for_tenant(&db, tenant_id, 5).await?;
    super::enforce_ip_allowlist(&tenant_db, tenant_id, &headers).await?;
    let hash = refresh_hash(&body.refresh_token);

    let mut tx = tenant_db.begin().await.map_err(map_db_error)?;
    let found: Option<RefreshTokenRow> = sqlx::query_as(
        r#"SELECT id, user_id, revoked_at IS NOT NULL, replaced_by, last_used_at
           FROM auth.refresh_tokens
           WHERE token_hash = $1 AND expires_at > now()
           FOR UPDATE"#,
    )
    .bind(&hash)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let Some((token_id, user_id, revoked, replaced_by, last_used_at)) = found else {
        tx.rollback().await.ok();
        return Err(ApiError::Unauthorized);
    };
    // Idle timeout: a session untouched for too long is dead even if the
    // absolute 30-day expiry has not passed. Revoke the family on the way out.
    let idle_hours: i64 = std::env::var("REFRESH_IDLE_HOURS")
        .ok()
        .and_then(|value| value.parse().ok())
        .filter(|hours| *hours > 0)
        .unwrap_or(8);
    if !revoked && last_used_at < Utc::now() - chrono::Duration::hours(idle_hours) {
        sqlx::query(
            "UPDATE auth.refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL",
        )
        .bind(user_id)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
        tx.commit().await.ok();
        return Err(ApiError::Unauthorized);
    }
    if revoked {
        // Two tabs refreshing the same token is benign: hand back the live
        // successor. Only a reuse whose successor is gone looks like theft.
        let successor_alive: bool = match replaced_by {
            Some(next) => sqlx::query_scalar::<_, bool>(
                "SELECT revoked_at IS NULL AND expires_at > now() FROM auth.refresh_tokens WHERE id = $1",
            )
            .bind(next)
            .fetch_optional(&mut *tx)
            .await
            .map_err(map_db_error)?
            .unwrap_or(false),
            None => false,
        };
        if successor_alive {
            tx.rollback().await.ok();
            return Err(ApiError::Conflict(
                "another tab already refreshed this session".into(),
            ));
        }
        sqlx::query(
            "UPDATE auth.refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL",
        )
        .bind(user_id)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
        tx.commit().await.ok();
        return Err(ApiError::Unauthorized);
    }
    let row = sqlx::query_as::<_, UserRow>(
        r#"SELECT id, tenant_id, email, full_name, password_hash, status,
                  locked_until, mfa_enabled, mfa_secret, mfa_recovery_codes,
                  token_version
           FROM auth.users WHERE id = $1"#,
    )
    .bind(user_id)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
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
    .map_err(map_db_error)?;
    let permissions: Vec<String> =
        sqlx::query_scalar("SELECT * FROM auth.effective_permissions($1)")
            .bind(user_id)
            .fetch_all(&mut *tx)
            .await
            .map_err(map_db_error)?;
    let new_refresh = new_refresh_token(tenant_id);
    let new_id: Uuid = sqlx::query_scalar(
        "INSERT INTO auth.refresh_tokens (user_id, token_hash, expires_at)
         VALUES ($1, $2, now() + interval '30 days') RETURNING id",
    )
    .bind(user_id)
    .bind(refresh_hash(&new_refresh))
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    sqlx::query(
        "UPDATE auth.refresh_tokens SET revoked_at = now(), replaced_by = $2 WHERE id = $1",
    )
    .bind(token_id)
    .bind(new_id)
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let tenant_slug: String = sqlx::query_scalar("SELECT slug FROM org.tenants WHERE id = $1")
        .bind(tenant_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;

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
        row.token_version,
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

pub(super) async fn list_sessions(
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
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn revoke_session(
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
    .map_err(map_db_error)?
    .rows_affected();
    if affected == 0 {
        return Err(ApiError::NotFound);
    }
    Ok(StatusCode::NO_CONTENT)
}

type ProfileRow = (
    String,
    String,
    String,
    String,
    String,
    Option<DateTime<Utc>>,
);

async fn profile_row(db: &Db, user: &AuthUser) -> ApiResult<ProfileRow> {
    sqlx::query_as::<_, ProfileRow>(
        r#"SELECT email, full_name, job_title, language, timezone, password_changed_at
           FROM auth.users WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(user.user_id())
    .bind(user.tenant_id())
    .fetch_one(db)
    .await
    .map_err(map_db_error)
}

fn profile_json(user: &AuthUser, row: &ProfileRow) -> serde_json::Value {
    serde_json::json!({
        "user_id": user.user_id(),
        "tenant_id": user.tenant_id(),
        "email": row.0,
        "full_name": row.1,
        "job_title": row.2,
        "language": row.3,
        "timezone": row.4,
        "password_changed_at": row.5,
        "roles": user.0.roles,
        "permissions": user.0.perms,
    })
}

pub(super) async fn me(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    let row = profile_row(&db, &user).await?;
    Ok(Json(ApiResponse::new(profile_json(&user, &row))))
}

pub(super) async fn update_me(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<UpdateMeRequest>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    let current = profile_row(&db, &user).await?;
    let field =
        |value: &Option<String>, fallback: &str, max: usize, name: &str| -> ApiResult<String> {
            match value {
                None => Ok(fallback.to_owned()),
                Some(v) => {
                    let v = v.trim();
                    if v.is_empty() || v.chars().count() > max {
                        return Err(ApiError::Validation(format!(
                            "{name} must be 1-{max} characters"
                        )));
                    }
                    Ok(v.to_owned())
                }
            }
        };
    let full_name = field(&body.full_name, &current.1, 200, "full_name")?;
    // Job title may be cleared; language/timezone fall back to the stored value.
    let job_title = match &body.job_title {
        Some(v) if v.trim().chars().count() <= 120 => v.trim().to_owned(),
        Some(_) => return Err(ApiError::Validation("job_title is too long".into())),
        None => current.2.clone(),
    };
    let language = field(&body.language, &current.3, 35, "language")?;
    let timezone = field(&body.timezone, &current.4, 64, "timezone")?;
    sqlx::query(
        r#"UPDATE auth.users SET full_name = $1, job_title = $2, language = $3, timezone = $4
           WHERE id = $5 AND tenant_id = $6"#,
    )
    .bind(&full_name)
    .bind(&job_title)
    .bind(&language)
    .bind(&timezone)
    .bind(user.user_id())
    .bind(user.tenant_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    write_audit(
        &db,
        user.tenant_id(),
        Some(user.user_id()),
        "profile.updated",
        "user",
        user.user_id(),
        None,
    )
    .await;
    let row = profile_row(&db, &user).await?;
    Ok(Json(ApiResponse::new(profile_json(&user, &row))))
}

pub(super) async fn change_password(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<ChangePasswordRequest>,
) -> ApiResult<StatusCode> {
    if body.new_password.len() < 12 {
        return Err(ApiError::Validation(
            "new_password must be at least 12 characters".into(),
        ));
    }
    if body.current_password == body.new_password {
        return Err(ApiError::Validation(
            "new_password must differ from current_password".into(),
        ));
    }
    let stored: String =
        sqlx::query_scalar("SELECT password_hash FROM auth.users WHERE id = $1 AND tenant_id = $2")
            .bind(user.user_id())
            .bind(user.tenant_id())
            .fetch_one(&db)
            .await
            .map_err(map_db_error)?;
    if !verify_password(&body.current_password, &stored)? {
        return Err(ApiError::Unauthorized);
    }
    let hash = hash_password(&body.new_password)?;
    sqlx::query(
        "UPDATE auth.users SET password_hash = $1, password_changed_at = now(), token_version = token_version + 1 WHERE id = $2 AND tenant_id = $3",
    )
    .bind(&hash)
    .bind(user.user_id())
    .bind(user.tenant_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    // Revoke refresh tokens so the session cannot be renewed. Existing access
    // tokens remain valid until their TTL (stateless JWT); token_version is
    // bumped for future enforcement and auditability.
    sqlx::query(
        "UPDATE auth.refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL",
    )
    .bind(user.user_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    write_audit(
        &db,
        user.tenant_id(),
        Some(user.user_id()),
        "password.changed",
        "user",
        user.user_id(),
        None,
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

/// Best-effort immediate access-token revocation: denylist this token's `jti`
/// in Redis until its natural expiry. The gateway checks the same key. This
/// never fails logout — the refresh family is already revoked and Redis is an
/// optimization with a short timeout.
async fn denylist_access_jti(user: &AuthUser) {
    if user.0.jti.is_empty() {
        return;
    }
    let outcome = tokio::time::timeout(std::time::Duration::from_millis(800), async {
        let url = std::env::var("REDIS_URL").ok()?;
        let client = redis::Client::open(url).ok()?;
        let mut conn = client.get_multiplexed_async_connection().await.ok()?;
        let ttl = (user.0.exp as i64 - chrono::Utc::now().timestamp()).max(1);
        let key = hrms_security::revocation_key(&user.0.jti);
        let _: () = redis::cmd("SETEX")
            .arg(key)
            .arg(ttl)
            .arg("1")
            .query_async(&mut conn)
            .await
            .ok()?;
        Some(())
    })
    .await;
    if outcome.is_err() {
        tracing::warn!(user_id = %user.user_id(), "timed out denylisting access token jti");
    }
}

pub(super) async fn logout(user: AuthUser, Extension(db): Extension<Db>) -> ApiResult<StatusCode> {
    // The refresh token family is revoked so the session cannot be renewed; the
    // current access token's jti is denylisted at the gateway until expiry.
    sqlx::query(
        "UPDATE auth.refresh_tokens SET revoked_at = now()
         WHERE user_id = $1 AND revoked_at IS NULL",
    )
    .bind(user.user_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    denylist_access_jti(&user).await;
    tracing::info!(user_id = %user.user_id(), "logout");
    Ok(StatusCode::NO_CONTENT)
}

/// Revoke all sessions and bump token_version so no refresh token can mint a
/// new access token for this user. Existing access tokens remain valid until
/// TTL (stateless JWT) — see docs/SECURITY_HARDENING_STATUS.md.
pub(super) async fn logout_all(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<StatusCode> {
    sqlx::query(
        "UPDATE auth.users SET token_version = token_version + 1 WHERE id = $1 AND tenant_id = $2",
    )
    .bind(user.user_id())
    .bind(user.tenant_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    sqlx::query(
        "UPDATE auth.refresh_tokens SET revoked_at = now()
         WHERE user_id = $1 AND revoked_at IS NULL",
    )
    .bind(user.user_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    // Revoke the current access token immediately too; other outstanding
    // tokens are bounded by TTL until gateway token_version checks exist.
    denylist_access_jti(&user).await;
    write_audit(
        &db,
        user.tenant_id(),
        Some(user.user_id()),
        "auth.logout_all",
        "user",
        user.user_id(),
        None,
    )
    .await;
    tracing::info!(user_id = %user.user_id(), "logout_all");
    Ok(StatusCode::NO_CONTENT)
}
