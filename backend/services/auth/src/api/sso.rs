//! OpenID Connect single sign-on (Google, Microsoft Entra, Okta, any OIDC IdP).
//!
//! Flow: the browser starts at `/sso/start` (tenant slug + optional return
//! path), is redirected to the IdP, and comes back to `/sso/callback` with a
//! code. The callback verifies the ID token (asymmetric signature from the
//! issuer JWKS, issuer, audience, expiry, nonce), links the identity to a
//! tenant account by subject or verified email, and hands the browser a
//! one-time code. `/sso/exchange` trades that code for the normal session
//! response, so tokens never appear in a URL or browser history.

use axum::Json;
use axum::Router;
use axum::extract::{Extension, Query};
use axum::response::Redirect;
use axum::routing::{get, post};
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error, pool_for_tenant};
use hrms_security::JwtConfig;
use jsonwebtoken::Algorithm;
use serde::Deserialize;
use uuid::Uuid;

use super::refresh_hash;
use super::session::complete_login;

const DEFAULT_FRONTEND_CALLBACK: &str = "http://localhost:3000/sso/callback";

#[derive(Clone)]
struct SsoConfig {
    display_name: String,
    issuer: String,
    client_id: String,
    client_secret: String,
    /// The IdP redirects here: the backend callback through the gateway.
    redirect_uri: String,
    /// Where the callback sends the browser afterwards (frontend page).
    frontend_callback: String,
    default_role: String,
    auto_provision: bool,
}

fn env_value(key: &str) -> Option<String> {
    std::env::var(key)
        .ok()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}

fn config() -> Option<SsoConfig> {
    let enabled = matches!(
        std::env::var("SSO_ENABLED").as_deref(),
        Ok("1") | Ok("true") | Ok("TRUE")
    );
    if !enabled {
        return None;
    }
    Some(SsoConfig {
        display_name: env_value("SSO_DISPLAY_NAME").unwrap_or_else(|| "SSO".into()),
        issuer: env_value("SSO_ISSUER_URL")?,
        client_id: env_value("SSO_CLIENT_ID")?,
        client_secret: env_value("SSO_CLIENT_SECRET")?,
        redirect_uri: env_value("SSO_REDIRECT_URI")?,
        frontend_callback: env_value("SSO_FRONTEND_CALLBACK")
            .unwrap_or_else(|| DEFAULT_FRONTEND_CALLBACK.into()),
        default_role: env_value("SSO_DEFAULT_ROLE").unwrap_or_else(|| "employee".into()),
        auto_provision: !matches!(
            std::env::var("SSO_AUTO_PROVISION").as_deref(),
            Ok("0") | Ok("false") | Ok("FALSE")
        ),
    })
}

fn configured() -> ApiResult<SsoConfig> {
    config().ok_or_else(|| ApiError::Validation("SSO is not configured on this deployment".into()))
}

pub fn routes() -> Router {
    Router::new()
        .route("/api/v1/auth/sso/config", get(sso_config))
        .route("/api/v1/auth/sso/start", get(sso_start))
        .route("/api/v1/auth/sso/callback", get(sso_callback))
        .route("/api/v1/auth/sso/exchange", post(sso_exchange))
}

/// Public discovery for the sign-in page: no secrets, just whether to show
/// the button and what to call it.
async fn sso_config() -> Json<ApiResponse<serde_json::Value>> {
    let cfg = config();
    Json(ApiResponse::new(serde_json::json!({
        "enabled": cfg.is_some(),
        "display_name": cfg.map(|cfg| cfg.display_name).unwrap_or_else(|| "SSO".into()),
    })))
}

#[derive(Deserialize)]
struct StartQuery {
    tenant_slug: String,
    return_to: Option<String>,
}

fn safe_return_to(value: Option<String>) -> Option<String> {
    value
        .map(|path| path.trim().to_owned())
        .filter(|path| path.starts_with('/') && !path.starts_with("//"))
}

fn http_client() -> ApiResult<reqwest::Client> {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|_| ApiError::Internal)
}

#[derive(Deserialize)]
struct Discovery {
    issuer: String,
    authorization_endpoint: String,
    token_endpoint: String,
    jwks_uri: String,
}

/// Fetches the provider metadata and pins it to the configured issuer (an
/// attacker-controlled discovery document must not redirect us elsewhere).
async fn discovery(cfg: &SsoConfig, http: &reqwest::Client) -> ApiResult<Discovery> {
    let url = format!(
        "{}/.well-known/openid-configuration",
        cfg.issuer.trim_end_matches('/')
    );
    let response = http.get(&url).send().await.map_err(|e| {
        tracing::warn!(error = %e, "oidc discovery request failed");
        ApiError::Internal
    })?;
    if !response.status().is_success() {
        return Err(ApiError::Internal);
    }
    let document: Discovery = response.json().await.map_err(|_| ApiError::Internal)?;
    if document.issuer.trim_end_matches('/') != cfg.issuer.trim_end_matches('/') {
        tracing::error!(expected = %cfg.issuer, got = %document.issuer, "oidc issuer mismatch");
        return Err(ApiError::Internal);
    }
    Ok(document)
}

async fn sso_start(
    Extension(db): Extension<Db>,
    headers: axum::http::HeaderMap,
    Query(query): Query<StartQuery>,
) -> ApiResult<Redirect> {
    let cfg = configured()?;
    let tenant_slug = non_empty(&query.tenant_slug, "tenant_slug")?;
    // Only active tenants can start a sign-in; the registry is the master DB.
    let tenant_id: Uuid =
        sqlx::query_scalar("SELECT id FROM org.tenants WHERE slug = $1 AND status = 'active'")
            .bind(&tenant_slug)
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?
            .ok_or(ApiError::NotFound)?;
    let tenant_db = pool_for_tenant(&db, tenant_id, 5).await?;
    super::enforce_ip_allowlist(&tenant_db, tenant_id, &headers).await?;

    let nonce = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    let state = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    sqlx::query(
        "INSERT INTO auth.sso_states (state_hash, tenant_slug, nonce, return_to, expires_at)
         VALUES ($1, $2, $3, $4, now() + interval '10 minutes')",
    )
    .bind(refresh_hash(&state))
    .bind(&tenant_slug)
    .bind(&nonce)
    .bind(safe_return_to(query.return_to))
    .execute(&db)
    .await
    .map_err(map_db_error)?;

    let http = http_client()?;
    let document = discovery(&cfg, &http).await?;
    let mut url =
        reqwest::Url::parse(&document.authorization_endpoint).map_err(|_| ApiError::Internal)?;
    url.query_pairs_mut()
        .append_pair("response_type", "code")
        .append_pair("client_id", &cfg.client_id)
        .append_pair("redirect_uri", &cfg.redirect_uri)
        .append_pair("scope", "openid email profile")
        .append_pair("state", &state)
        .append_pair("nonce", &nonce);
    Ok(Redirect::to(url.as_str()))
}

#[derive(Deserialize)]
struct CallbackQuery {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

#[derive(Deserialize)]
struct IdClaims {
    sub: String,
    email: Option<String>,
    email_verified: Option<bool>,
    name: Option<String>,
    nonce: Option<String>,
}

#[derive(Deserialize)]
struct TokenResponse {
    id_token: Option<String>,
}

async fn sso_callback(
    Extension(db): Extension<Db>,
    Extension(jwt): Extension<JwtConfig>,
    Query(query): Query<CallbackQuery>,
) -> ApiResult<Redirect> {
    let cfg = configured()?;
    if let Some(error) = &query.error {
        return Err(ApiError::Validation(format!(
            "identity provider error: {error}"
        )));
    }
    let code = query.code.ok_or(ApiError::Unauthorized)?;
    let state = query.state.ok_or(ApiError::Unauthorized)?;

    // Single use: the UPDATE consumes the row atomically.
    let row: Option<(String, String, Option<String>)> = sqlx::query_as(
        "UPDATE auth.sso_states SET used_at = now()
         WHERE state_hash = $1 AND used_at IS NULL AND expires_at > now()
         RETURNING tenant_slug, nonce, return_to",
    )
    .bind(refresh_hash(&state))
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let (tenant_slug, nonce, return_to) = row.ok_or(ApiError::Unauthorized)?;

    let tenant_id: Uuid =
        sqlx::query_scalar("SELECT id FROM org.tenants WHERE slug = $1 AND status = 'active'")
            .bind(&tenant_slug)
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?
            .ok_or(ApiError::NotFound)?;
    let tenant_db = pool_for_tenant(&db, tenant_id, 5).await?;

    let http = http_client()?;
    let document = discovery(&cfg, &http).await?;
    let response = http
        .post(&document.token_endpoint)
        .form(&[
            ("grant_type", "authorization_code"),
            ("code", code.as_str()),
            ("redirect_uri", cfg.redirect_uri.as_str()),
            ("client_id", cfg.client_id.as_str()),
            ("client_secret", cfg.client_secret.as_str()),
        ])
        .send()
        .await
        .map_err(|e| {
            tracing::warn!(error = %e, "oidc token exchange failed");
            ApiError::Internal
        })?;
    if !response.status().is_success() {
        tracing::warn!(status = %response.status(), "oidc token endpoint rejected the code");
        return Err(ApiError::Unauthorized);
    }
    let tokens: TokenResponse = response.json().await.map_err(|_| ApiError::Unauthorized)?;
    let id_token = tokens.id_token.ok_or(ApiError::Unauthorized)?;

    let claims = verify_id_token(&id_token, &cfg, &document, &nonce, &http).await?;
    if claims.email_verified == Some(false) {
        return Err(ApiError::Forbidden);
    }
    let email = claims
        .email
        .as_deref()
        .map(str::trim)
        .filter(|email| email.contains('@'))
        .map(str::to_lowercase)
        .ok_or_else(|| {
            ApiError::Validation("the identity provider returned no email address".into())
        })?;

    let user_id = resolve_user(&tenant_db, tenant_id, &claims, &email, &cfg).await?;
    let login = complete_login(&tenant_db, &jwt, &tenant_slug, user_id).await?;

    // Hand the browser a one-time code instead of tokens.
    let exchange_code = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    sqlx::query(
        "INSERT INTO auth.sso_codes (code_hash, payload, expires_at)
         VALUES ($1, $2, now() + interval '2 minutes')",
    )
    .bind(refresh_hash(&exchange_code))
    .bind(serde_json::to_value(&login).map_err(|_| ApiError::Internal)?)
    .execute(&db)
    .await
    .map_err(map_db_error)?;

    let mut url = reqwest::Url::parse(&cfg.frontend_callback).map_err(|_| ApiError::Internal)?;
    url.query_pairs_mut().append_pair("code", &exchange_code);
    if let Some(return_to) = return_to {
        url.query_pairs_mut().append_pair("return_to", &return_to);
    }
    Ok(Redirect::to(url.as_str()))
}

/// Verifies signature (asymmetric only), issuer, audience, expiry and nonce.
async fn verify_id_token(
    id_token: &str,
    cfg: &SsoConfig,
    document: &Discovery,
    expected_nonce: &str,
    http: &reqwest::Client,
) -> ApiResult<IdClaims> {
    let header = jsonwebtoken::decode_header(id_token).map_err(|_| ApiError::Unauthorized)?;
    // A symmetric algorithm would let anyone forge a token using public data.
    if !matches!(
        header.alg,
        Algorithm::RS256
            | Algorithm::RS384
            | Algorithm::RS512
            | Algorithm::ES256
            | Algorithm::ES384
            | Algorithm::PS256
            | Algorithm::PS384
            | Algorithm::PS512
    ) {
        return Err(ApiError::Unauthorized);
    }
    let kid = header.kid.ok_or(ApiError::Unauthorized)?;
    let jwks: jsonwebtoken::jwk::JwkSet = http
        .get(&document.jwks_uri)
        .send()
        .await
        .map_err(|_| ApiError::Internal)?
        .json()
        .await
        .map_err(|_| ApiError::Internal)?;
    let jwk = jwks.find(&kid).ok_or(ApiError::Unauthorized)?;
    let key = jsonwebtoken::DecodingKey::from_jwk(jwk).map_err(|_| ApiError::Unauthorized)?;

    let mut validation = jsonwebtoken::Validation::new(header.alg);
    validation.set_audience(&[cfg.client_id.as_str()]);
    validation.set_issuer(&[cfg.issuer.as_str()]);
    validation.set_required_spec_claims(&["exp", "iss", "aud"]);
    let data = jsonwebtoken::decode::<IdClaims>(id_token, &key, &validation).map_err(|e| {
        tracing::warn!(error = %e, "id token rejected");
        ApiError::Unauthorized
    })?;
    if data.claims.nonce.as_deref() != Some(expected_nonce) {
        tracing::warn!("id token nonce mismatch");
        return Err(ApiError::Unauthorized);
    }
    Ok(data.claims)
}

/// Links the IdP identity to a tenant account: by subject first, then by
/// verified email; otherwise provisions one with the configured default role.
async fn resolve_user(
    tenant_db: &Db,
    tenant_id: Uuid,
    claims: &IdClaims,
    email: &str,
    cfg: &SsoConfig,
) -> ApiResult<Uuid> {
    let by_subject: Option<(Uuid, String)> = sqlx::query_as(
        "SELECT id, status FROM auth.users WHERE tenant_id = $1 AND sso_subject = $2",
    )
    .bind(tenant_id)
    .bind(&claims.sub)
    .fetch_optional(tenant_db)
    .await
    .map_err(map_db_error)?;
    if let Some((id, status)) = by_subject {
        return if status == "active" {
            Ok(id)
        } else {
            Err(ApiError::Forbidden)
        };
    }

    // Email-based linking (and auto-provisioning below) requires a
    // provider-verified email address; an absent/unverified claim must not
    // be able to claim an existing account that shares the address.
    // Subject-linked accounts above are unaffected: the subject is the
    // stable IdP identity and was linked under the same rule.
    if claims.email_verified != Some(true) {
        return Err(ApiError::Forbidden);
    }

    let by_email: Option<(Uuid, String)> = sqlx::query_as(
        "SELECT id, status FROM auth.users WHERE tenant_id = $1 AND lower(email) = lower($2)",
    )
    .bind(tenant_id)
    .bind(email)
    .fetch_optional(tenant_db)
    .await
    .map_err(map_db_error)?;
    if let Some((id, status)) = by_email {
        if status != "active" {
            return Err(ApiError::Forbidden);
        }
        sqlx::query("UPDATE auth.users SET sso_subject = $1 WHERE id = $2 AND sso_subject IS NULL")
            .bind(&claims.sub)
            .bind(id)
            .execute(tenant_db)
            .await
            .map_err(map_db_error)?;
        return Ok(id);
    }

    if !cfg.auto_provision {
        return Err(ApiError::Forbidden);
    }
    let role_id: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM auth.roles WHERE name = $1 AND tenant_id IS NULL")
            .bind(&cfg.default_role)
            .fetch_optional(tenant_db)
            .await
            .map_err(map_db_error)?;
    let role_id = role_id.ok_or_else(|| {
        ApiError::Validation(format!(
            "default SSO role '{}' does not exist",
            cfg.default_role
        ))
    })?;
    let full_name = claims
        .name
        .as_deref()
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| email.split('@').next().unwrap_or(email));
    // SSO accounts never sign in with a password: store a hash of a random
    // secret nobody knows instead of an empty/known value.
    let placeholder = hrms_security::hash_password(&Uuid::new_v4().to_string())?;
    let inserted: Result<Uuid, sqlx::Error> = async {
        let mut tx = tenant_db.begin().await?;
        let user_id: Uuid = sqlx::query_scalar(
            "INSERT INTO auth.users (tenant_id, email, full_name, password_hash, sso_subject)
             VALUES ($1, $2, $3, $4, $5) RETURNING id",
        )
        .bind(tenant_id)
        .bind(email)
        .bind(full_name)
        .bind(&placeholder)
        .bind(&claims.sub)
        .fetch_one(&mut *tx)
        .await?;
        sqlx::query("INSERT INTO auth.user_roles (user_id, role_id) VALUES ($1, $2)")
            .bind(user_id)
            .bind(role_id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(user_id)
    }
    .await;
    match inserted {
        Ok(id) => Ok(id),
        // Concurrent first sign-in: the other request inserted the account.
        Err(sqlx::Error::Database(db_err)) if db_err.code().as_deref() == Some("23505") => {
            let id: Uuid = sqlx::query_scalar(
                "SELECT id FROM auth.users WHERE tenant_id = $1 AND lower(email) = lower($2)",
            )
            .bind(tenant_id)
            .bind(email)
            .fetch_one(tenant_db)
            .await
            .map_err(map_db_error)?;
            Ok(id)
        }
        Err(error) => Err(map_db_error(error)),
    }
}

#[derive(Deserialize)]
struct ExchangeRequest {
    code: String,
}

/// Trades the one-time code for the session response; tokens never touched
/// the URL.
async fn sso_exchange(
    Extension(db): Extension<Db>,
    Json(body): Json<ExchangeRequest>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    let payload: Option<serde_json::Value> = sqlx::query_scalar(
        "UPDATE auth.sso_codes SET used_at = now()
         WHERE code_hash = $1 AND used_at IS NULL AND expires_at > now()
         RETURNING payload",
    )
    .bind(refresh_hash(&body.code))
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let payload = payload.ok_or(ApiError::Unauthorized)?;
    Ok(Json(ApiResponse::new(payload)))
}
