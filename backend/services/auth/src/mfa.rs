use sha2::{Digest, Sha256};
use totp_rs::{Builder, Secret, Totp};

use axum::extract::{Extension, FromRequestParts};
use axum::http::StatusCode;
use axum::http::header::AUTHORIZATION;
use axum::http::request::Parts;
use axum::routing::post;
use axum::{Json, Router};
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, JwtConfig, verify_password};
use serde::Deserialize;
use serde_json::json;
use uuid::Uuid;

pub const ISSUER: &str = "MyHRMS";
pub const RECOVERY_CODE_COUNT: usize = 10;

/// Lifetime of the restricted token handed out instead of a session when the
/// platform requires MFA and the administrator has not enrolled yet.
pub const SETUP_TOKEN_TTL_SECONDS: i64 = 600;

/// Setup tokens are signed with `<issuer>:mfa-setup`. The normal `AuthUser`
/// extractor validates the plain issuer, so a setup token is rejected by every
/// ordinary endpoint (in this service and in every other service) and is only
/// accepted by `MfaSetupUser` on the enroll/activate routes.
const SETUP_ISSUER_SUFFIX: &str = ":mfa-setup";

fn setup_config(jwt: &JwtConfig) -> JwtConfig {
    JwtConfig {
        secret: jwt.secret.clone(),
        issuer: format!("{}{}", jwt.issuer, SETUP_ISSUER_SUFFIX),
    }
}

/// Issues the short-lived, enroll-only token for an administrator who must set
/// up MFA before a real session may be created.
pub fn issue_setup_token(
    jwt: &JwtConfig,
    user_id: Uuid,
    tenant_id: Uuid,
) -> ApiResult<(String, i64)> {
    let token = hrms_security::issue(
        &setup_config(jwt),
        user_id,
        tenant_id,
        Vec::new(),
        Vec::new(),
        0,
        SETUP_TOKEN_TTL_SECONDS,
    )?;
    Ok((token, SETUP_TOKEN_TTL_SECONDS))
}

/// Principal for the MFA enrollment endpoints: a normal session token
/// (voluntary enrollment) or the restricted setup token from login. No second
/// factor is required to enroll - the password was already verified at login.
pub struct MfaSetupUser(pub AuthUser);

impl<S> FromRequestParts<S> for MfaSetupUser
where
    S: Send + Sync,
{
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        if let Ok(user) = AuthUser::from_request_parts(parts, state).await {
            return Ok(Self(user));
        }
        let Extension(jwt) = Extension::<JwtConfig>::from_request_parts(parts, state)
            .await
            .map_err(|_| ApiError::Internal)?;
        let header = parts
            .headers
            .get(AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            .ok_or(ApiError::Unauthorized)?;
        let token = header
            .strip_prefix("Bearer ")
            .ok_or(ApiError::Unauthorized)?;
        let claims = hrms_security::verify(&setup_config(&jwt), token)?;
        Ok(Self(AuthUser(claims)))
    }
}

pub fn routes() -> Router {
    Router::new()
        .route("/api/v1/auth/mfa/status", axum::routing::get(status))
        .route("/api/v1/auth/mfa/enroll", post(enroll))
        .route("/api/v1/auth/mfa/activate", post(activate))
        .route("/api/v1/auth/mfa/disable", post(disable))
}

async fn status(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    let enabled: Option<bool> =
        sqlx::query_scalar("SELECT mfa_enabled FROM auth.users WHERE id = $1 AND tenant_id = $2")
            .bind(user.user_id())
            .bind(user.tenant_id())
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(json!({
        "enabled": enabled.ok_or(ApiError::NotFound)?,
    }))))
}

async fn audit(db: &Db, tenant: Uuid, actor: Uuid, action: &str) {
    if let Err(error) = sqlx::query(
        r#"INSERT INTO shared.audit_logs (tenant_id, actor_id, action, entity_type, entity_id)
           VALUES ($1, $2, $3, 'user', $2)"#,
    )
    .bind(tenant)
    .bind(actor)
    .bind(action)
    .execute(db)
    .await
    {
        tracing::error!(%error, action, "audit write failed");
    }
}

#[derive(Debug, Deserialize)]
struct CodeRequest {
    code: String,
}

#[derive(Debug, Deserialize)]
struct DisableRequest {
    /// Current password (one step-up factor). Optional when `code` is supplied.
    password: Option<String>,
    /// Current 6-digit TOTP code from the authenticator app (alternative factor).
    code: Option<String>,
}

/// Starts enrollment: stores a fresh secret (not yet enabled) and returns the
/// otpauth URL plus one-time recovery codes. Re-running replaces an unfinished
/// enrollment but never touches an enabled one.
async fn enroll(
    MfaSetupUser(user): MfaSetupUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    let email: Option<String> =
        sqlx::query_scalar("SELECT email FROM auth.users WHERE id = $1 AND tenant_id = $2")
            .bind(user.user_id())
            .bind(user.tenant_id())
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?;
    let email = email.ok_or(ApiError::NotFound)?;

    let secret = generate_secret();
    let recovery_codes = generate_recovery_codes();
    let hashed: Vec<String> = recovery_codes
        .iter()
        .map(|code| hash_recovery_code(code))
        .collect();

    let updated = sqlx::query(
        r#"UPDATE auth.users SET mfa_secret = $1, mfa_recovery_codes = $2
           WHERE id = $3 AND tenant_id = $4 AND mfa_enabled = false"#,
    )
    .bind(&secret)
    .bind(&hashed)
    .bind(user.user_id())
    .bind(user.tenant_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?
    .rows_affected();
    if updated == 0 {
        return Err(ApiError::Conflict(
            "MFA is already enabled; disable it first".into(),
        ));
    }
    audit(
        &db,
        user.tenant_id(),
        user.user_id(),
        "mfa.enrollment_started",
    )
    .await;
    Ok(Json(ApiResponse::new(json!({
        "secret": secret,
        "otpauth_url": otpauth_url(&secret, &email),
        "recovery_codes": recovery_codes,
    }))))
}

async fn activate(
    MfaSetupUser(user): MfaSetupUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CodeRequest>,
) -> ApiResult<StatusCode> {
    let row: Option<(String, Option<String>, bool)> = sqlx::query_as(
        "SELECT email, mfa_secret, mfa_enabled FROM auth.users WHERE id = $1 AND tenant_id = $2",
    )
    .bind(user.user_id())
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let (email, secret, enabled) = row.ok_or(ApiError::NotFound)?;
    if enabled {
        return Err(ApiError::Conflict("MFA is already enabled".into()));
    }
    let secret = secret.ok_or(ApiError::Validation("start enrollment first".into()))?;
    if !verify_code(&secret, &email, &body.code) {
        return Err(ApiError::Unauthorized);
    }
    sqlx::query("UPDATE auth.users SET mfa_enabled = true WHERE id = $1 AND tenant_id = $2")
        .bind(user.user_id())
        .bind(user.tenant_id())
        .execute(&db)
        .await
        .map_err(map_db_error)?;
    audit(&db, user.tenant_id(), user.user_id(), "mfa.enabled").await;
    Ok(StatusCode::NO_CONTENT)
}

async fn disable(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<DisableRequest>,
) -> ApiResult<StatusCode> {
    let password = body
        .password
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let code = body
        .code
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    if password.is_none() && code.is_none() {
        return Err(ApiError::Validation(
            "provide your password or a current authenticator code".into(),
        ));
    }

    let row: Option<(String, String, Option<String>, bool)> = sqlx::query_as(
        "SELECT password_hash, email, mfa_secret, mfa_enabled
         FROM auth.users WHERE id = $1 AND tenant_id = $2",
    )
    .bind(user.user_id())
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let (hash, email, secret, mfa_enabled) = row.ok_or(ApiError::NotFound)?;

    // Either step-up factor is sufficient: the password, or a current TOTP
    // code from the authenticator app. A wrong value for either is a single
    // 401 so the client can show one inline error without signing the user out.
    let password_ok = match password {
        Some(value) => verify_password(value, &hash)?,
        None => false,
    };
    let code_ok = match code {
        Some(value) if mfa_enabled => secret
            .as_deref()
            .map(|stored| verify_code(stored, &email, value))
            .unwrap_or(false),
        _ => false,
    };
    if !password_ok && !code_ok {
        return Err(ApiError::Unauthorized);
    }

    sqlx::query(
        r#"UPDATE auth.users
           SET mfa_enabled = false, mfa_secret = NULL, mfa_recovery_codes = '{}'
           WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(user.user_id())
    .bind(user.tenant_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    audit(&db, user.tenant_id(), user.user_id(), "mfa.disabled").await;
    Ok(StatusCode::NO_CONTENT)
}

fn build(secret_base32: &str, account: &str) -> Option<Totp> {
    let secret = Secret::try_from_base32(secret_base32).ok()?;
    Builder::new()
        .with_secret(secret)
        .with_account_name(account)
        .with_issuer(Some(ISSUER))
        .build()
        .ok()
}

pub fn generate_secret() -> String {
    Secret::generate().to_base32()
}

pub fn otpauth_url(secret_base32: &str, account: &str) -> String {
    build(secret_base32, account)
        .and_then(|totp| totp.to_url().ok())
        .unwrap_or_default()
}

/// One-step tolerance either side of the current 30s window is totp-rs's
/// default skew; codes are compared in constant time by the library.
pub fn verify_code(secret_base32: &str, account: &str, code: &str) -> bool {
    let code: String = code.chars().filter(|c| c.is_ascii_digit()).collect();
    if code.len() != 6 {
        return false;
    }
    build(secret_base32, account)
        .and_then(|totp| totp.check_current(&code))
        .is_some()
}

/// Only used by tests and enrollment previews; never logged.
pub fn current_code(secret_base32: &str, account: &str) -> Option<String> {
    build(secret_base32, account).map(|totp| totp.generate_current().to_string())
}

pub fn generate_recovery_codes() -> Vec<String> {
    (0..RECOVERY_CODE_COUNT)
        .map(|_| {
            let hex = uuid::Uuid::new_v4().simple().to_string();
            hex.as_bytes()
                .chunks(4)
                .map(|chunk| std::str::from_utf8(chunk).unwrap_or(""))
                .collect::<Vec<_>>()
                .join("-")
                .to_uppercase()
        })
        .collect()
}

fn normalize(code: &str) -> String {
    code.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect::<String>()
        .to_uppercase()
}

pub fn hash_recovery_code(code: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(normalize(code).as_bytes());
    hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// Recovery codes are single-use: a match is removed from the stored set.
pub fn consume_recovery_code(stored: &mut Vec<String>, provided: &str) -> bool {
    let hash = hash_recovery_code(provided);
    match stored.iter().position(|candidate| *candidate == hash) {
        Some(index) => {
            stored.remove(index);
            true
        }
        None => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ACCOUNT: &str = "person@example.test";

    #[test]
    fn generated_secret_verifies_its_current_code() {
        let secret = generate_secret();
        let code = current_code(&secret, ACCOUNT).unwrap();
        assert!(verify_code(&secret, ACCOUNT, &code));
        assert!(!verify_code(&secret, ACCOUNT, "000000"));
        assert!(!verify_code(&secret, ACCOUNT, "abcdef"));
        assert!(otpauth_url(&secret, ACCOUNT).starts_with("otpauth://totp/"));
    }

    #[test]
    fn other_secrets_reject_the_code() {
        let secret = generate_secret();
        let other = generate_secret();
        let code = current_code(&secret, ACCOUNT).unwrap();
        assert!(!verify_code(&other, ACCOUNT, &code));
    }

    #[test]
    fn recovery_codes_are_single_use_and_format_insensitive() {
        let codes = generate_recovery_codes();
        assert_eq!(codes.len(), RECOVERY_CODE_COUNT);
        let mut stored: Vec<String> = codes.iter().map(|c| hash_recovery_code(c)).collect();
        let input = codes[0].to_lowercase().replace('-', " ");
        assert!(consume_recovery_code(&mut stored, &input));
        assert_eq!(stored.len(), RECOVERY_CODE_COUNT - 1);
        assert!(!consume_recovery_code(&mut stored, &codes[0]));
        assert!(!consume_recovery_code(&mut stored, "WRONG-CODE"));
    }
}
