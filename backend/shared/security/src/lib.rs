use axum::extract::{Extension, FromRequestParts};
use axum::http::header::AUTHORIZATION;
use axum::http::request::Parts;
use hrms_common::{ApiError, ApiResult};
use jsonwebtoken::{Algorithm, DecodingKey, EncodingKey, Header, Validation, decode, encode};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Clone, Debug)]
pub struct JwtConfig {
    pub secret: String,
    pub issuer: String,
}

impl JwtConfig {
    pub fn from_env() -> Self {
        let secret =
            std::env::var("JWT_SECRET").expect("JWT_SECRET must be set (see .env.example)");
        // A copied .env.example gives a publicly known key; in production that
        // is a forgeable authentication system, so refuse to start instead.
        if std::env::var("APP_ENV").as_deref() == Ok("production") {
            let placeholder = secret.contains("replace-with") || secret.contains("change-me");
            if placeholder || secret.len() < 32 {
                panic!(
                    "JWT_SECRET must be a random 32+ byte secret in production (not a placeholder)"
                );
            }
        }
        Self {
            secret,
            issuer: std::env::var("JWT_ISSUER").unwrap_or_else(|_| "hrms-local".into()),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Claims {
    pub sub: Uuid,
    pub tid: Uuid,
    pub roles: Vec<String>,
    pub perms: Vec<String>,
    pub iss: String,
    pub exp: usize,
    /// Monotonic credential version. Bumped on password change / logout-all so
    /// future enforcement can reject stale tokens; defaults to 0 for tokens
    /// issued before this field existed.
    #[serde(default)]
    pub ver: i32,
    /// Unique token id. The gateway denylists this in Redis on logout so an
    /// otherwise-valid access token can be revoked before its exp. Defaults to
    /// empty for tokens issued before this field existed (those skip the
    /// jti check and remain bounded by their short TTL).
    #[serde(default)]
    pub jti: String,
}

/// Redis key holding the denylisted `jti` of a revoked access token. The
/// gateway checks this and auth writes it on logout, so the format lives here
/// to keep both sides identical.
pub fn revocation_key(jti: &str) -> String {
    format!("hrms:rev:jti:{jti}")
}

pub fn issue(
    cfg: &JwtConfig,
    sub: Uuid,
    tid: Uuid,
    roles: Vec<String>,
    perms: Vec<String>,
    ver: i32,
    ttl_seconds: i64,
) -> ApiResult<String> {
    let exp = chrono::Utc::now().timestamp().saturating_add(ttl_seconds) as usize;
    let jti = Uuid::new_v4().to_string();
    let key = EncodingKey::from_secret(cfg.secret.as_bytes()).map_err(|e| {
        tracing::error!(error = %e, "invalid signing key");
        ApiError::Internal
    })?;
    encode(
        &Header::default(),
        &Claims {
            sub,
            tid,
            roles,
            perms,
            iss: cfg.issuer.clone(),
            exp,
            ver,
            jti,
        },
        &key,
    )
    .map_err(|e| {
        tracing::error!(error = %e, "token signing failed");
        ApiError::Internal
    })
}

pub fn verify(cfg: &JwtConfig, token: &str) -> ApiResult<Claims> {
    let mut validation = Validation::new(Algorithm::HS256);
    validation.leeway = 0; // no clock-skew grace: expiry must be exact
    validation.set_issuer(&[&cfg.issuer]);
    let key =
        DecodingKey::from_secret(cfg.secret.as_bytes()).map_err(|_| ApiError::Unauthorized)?;
    decode::<Claims>(token, &key, &validation)
        .map(|data| data.claims)
        .map_err(|_| ApiError::Unauthorized)
}

/// Set by tenant-routing middleware after a support grant validates. When
/// present, the effective tenant for this request is the granted tenant, not
/// the JWT's tenant. Never settable from request input directly.
#[derive(Clone, Copy, Debug)]
pub struct EffectiveTenant(pub Uuid);

/// Authenticated principal. Tenant comes from the signed token, never from the request.
#[derive(Clone, Debug)]
pub struct AuthUser(pub Claims);

impl AuthUser {
    pub fn user_id(&self) -> Uuid {
        self.0.sub
    }
    pub fn tenant_id(&self) -> Uuid {
        self.0.tid
    }
    pub fn has(&self, permission: &str) -> bool {
        self.0.perms.iter().any(|p| p == permission || p == "*")
    }
    pub fn has_role(&self, role: &str) -> bool {
        self.0.roles.iter().any(|r| r == role)
    }
}

impl<S> FromRequestParts<S> for AuthUser
where
    S: Send + Sync,
{
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let cfg = Extension::<JwtConfig>::from_request_parts(parts, state)
            .await
            .map_err(|_| ApiError::Internal)?;
        let header = parts
            .headers
            .get(AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .ok_or(ApiError::Unauthorized)?;
        let token = header
            .strip_prefix("Bearer ")
            .ok_or(ApiError::Unauthorized)?;
        let mut claims = verify(&cfg, token)?;
        if let Some(effective) = parts.extensions.get::<EffectiveTenant>() {
            claims.tid = effective.0;
        }
        Ok(AuthUser(claims))
    }
}

/// Roles that may act across the whole tenant (HR administration).
pub fn is_elevated(roles: &[String]) -> bool {
    let elevated = ["super_admin", "tenant_admin", "hr_manager", "hr_executive"];
    roles.iter().any(|r| elevated.contains(&r.as_str()))
}

/// Line-manager roles are scoped to their reporting line; elevated HR/admin roles are not.
pub fn is_manager_only(roles: &[String]) -> bool {
    roles.iter().any(|r| r == "manager") && !is_elevated(roles)
}

/// Backend permission check. Call in every protected handler; the UI is not trusted.
pub fn require(user: &AuthUser, permission: &'static str) -> ApiResult<()> {
    if user.has(permission) {
        Ok(())
    } else {
        Err(ApiError::Forbidden)
    }
}

#[derive(Clone)]
pub struct InternalToken(pub String);

/// Service-to-service calls use a shared secret, not a user token, and never
/// inherit user permissions — the caller must still pass explicit scope.
pub struct InternalAuth;

/// Constant-time equality for the shared internal token, so response timing
/// does not leak how many leading bytes matched. Length differences are
/// folded into the accumulator and the loop always runs to the longer input.
fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    let mut diff: u8 = if a.len() == b.len() { 0 } else { 1 };
    for i in 0..a.len().max(b.len()) {
        let x = a.get(i).copied().unwrap_or(0);
        let y = b.get(i).copied().unwrap_or(0);
        diff |= x ^ y;
    }
    diff == 0
}

impl<S> FromRequestParts<S> for InternalAuth
where
    S: Send + Sync,
{
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let Extension(expected) = Extension::<InternalToken>::from_request_parts(parts, state)
            .await
            .map_err(|_| ApiError::Internal)?;
        let provided = parts
            .headers
            .get("x-internal-token")
            .and_then(|v| v.to_str().ok())
            .ok_or(ApiError::Unauthorized)?;
        if !constant_time_eq(provided.as_bytes(), expected.0.as_bytes()) {
            return Err(ApiError::Unauthorized);
        }
        Ok(Self)
    }
}

pub fn hash_password(password: &str) -> ApiResult<String> {
    use argon2::{Argon2, PasswordHasher};
    // Argon2id with a random salt; the PHC string stores parameters and salt.
    Argon2::default()
        .hash_password(password.as_bytes())
        .map(|hash| hash.to_string())
        .map_err(|e| {
            tracing::error!(error = %e, "password hashing failed");
            ApiError::Internal
        })
}

pub fn verify_password(password: &str, hash: &str) -> ApiResult<bool> {
    use argon2::{Argon2, PasswordVerifier};
    Ok(Argon2::default()
        .verify_password(password.as_bytes(), hash)
        .is_ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_config() -> JwtConfig {
        JwtConfig {
            secret: "unit-test-secret-at-least-32-bytes-long".into(),
            issuer: "hrms-test".into(),
        }
    }

    #[test]
    fn token_round_trip_and_permission_check() {
        let cfg = test_config();
        let token = issue(
            &cfg,
            Uuid::new_v4(),
            Uuid::new_v4(),
            vec!["hr".into()],
            vec!["employee.create".into()],
            0,
            900,
        )
        .unwrap();
        let claims = verify(&cfg, &token).unwrap();
        let user = AuthUser(claims);
        assert_eq!(user.0.ver, 0);
        assert!(user.has("employee.create"));
        assert!(!user.has("payroll.process"));
        assert!(require(&user, "employee.create").is_ok());
        assert!(require(&user, "payroll.process").is_err());
    }

    #[test]
    fn forged_and_expired_tokens_are_rejected() {
        let cfg = test_config();
        let other = JwtConfig {
            secret: "a-completely-different-secret-32b".into(),
            issuer: "hrms-test".into(),
        };
        let token = issue(&cfg, Uuid::new_v4(), Uuid::new_v4(), vec![], vec![], 0, 900).unwrap();
        assert!(verify(&other, &token).is_err());
        let expired = issue(&cfg, Uuid::new_v4(), Uuid::new_v4(), vec![], vec![], 0, -60).unwrap();
        assert!(verify(&cfg, &expired).is_err());
    }

    #[test]
    fn argon2_hash_verifies_and_rejects_wrong_password() {
        let hash = hash_password("correct horse battery staple").unwrap();
        assert!(hash.starts_with("$argon2id$"));
        assert!(verify_password("correct horse battery staple", &hash).unwrap());
        assert!(!verify_password("wrong", &hash).unwrap());
    }

    #[test]
    fn scope_roles_separate_elevated_hr_from_line_managers() {
        let manager = vec!["manager".to_string()];
        let hr = vec!["manager".to_string(), "hr_manager".to_string()];
        let employee = vec!["employee".to_string()];
        assert!(is_manager_only(&manager));
        assert!(!is_manager_only(&hr));
        assert!(!is_manager_only(&employee));
        assert!(is_elevated(&hr));
        assert!(!is_elevated(&manager));
        assert!(!is_elevated(&employee));
    }

    #[test]
    fn constant_time_eq_matches_only_identical_bytes() {
        assert!(constant_time_eq(b"s3cret-token", b"s3cret-token"));
        assert!(!constant_time_eq(b"s3cret-token", b"s3cret-tokem"));
        assert!(!constant_time_eq(b"s3cret-token", b"s3cret"));
        assert!(!constant_time_eq(b"s3cret", b"s3cret-token"));
        assert!(!constant_time_eq(b"", b"x"));
        assert!(constant_time_eq(b"", b""));
    }
}
