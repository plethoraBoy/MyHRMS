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
use super::sso_identity::{Provisioning, SsoIdentity, resolve_user as resolve_sso_user};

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
    /// Explicit trust in the pinned IdP's directory identifiers for account
    /// linking when it omits the standard `email_verified` claim (Entra ID).
    /// Must stay false for any multi-tenant/common issuer.
    trust_email: bool,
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
        trust_email: matches!(
            std::env::var("SSO_TRUST_EMAIL").as_deref(),
            Ok("1") | Ok("true") | Ok("TRUE")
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

pub(super) fn safe_return_to(value: Option<String>) -> Option<String> {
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

#[derive(Deserialize, Default)]
struct IdClaims {
    sub: String,
    email: Option<String>,
    email_verified: Option<bool>,
    name: Option<String>,
    nonce: Option<String>,
    // Microsoft Entra ID claims. A managed Entra tenant often omits the
    // standard `email` and `email_verified` claims and identifies the user by
    // UPN (`preferred_username`/`upn`) plus the stable object/tenant ids.
    preferred_username: Option<String>,
    upn: Option<String>,
    oid: Option<String>,
    tid: Option<String>,
    /// Entra "email domain owner verified": true when the email domain is
    /// verified in the tenant. Used in place of `email_verified` when present.
    xms_edov: Option<bool>,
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
    let identity = resolve_identity(&claims, cfg.trust_email)?;

    // The platform control plane only links pre-existing operator accounts:
    // a tenant IdP must never auto-provision a platform administrator.
    let platform_slug = std::env::var("PLATFORM_TENANT_SLUG").unwrap_or_else(|_| "platform".into());
    let auto_provision = cfg.auto_provision && tenant_slug != platform_slug;

    let user_id = resolve_sso_user(
        &tenant_db,
        tenant_id,
        &SsoIdentity {
            subject: Some(&identity.subject),
            email: &identity.email,
            email_verified: identity.email_verified,
            full_name: identity.full_name.as_deref(),
        },
        &Provisioning {
            default_role: &cfg.default_role,
            auto_provision,
        },
    )
    .await?;
    let login = complete_login(&tenant_db, &jwt, &tenant_slug, user_id).await?;
    hand_off(&db, &cfg.frontend_callback, &login, return_to.as_deref()).await
}

/// Hands the browser a one-time code instead of tokens; `/sso/exchange`
/// trades it for the session. Shared with the SAML ACS.
pub(super) async fn hand_off(
    master_db: &Db,
    frontend_callback: &str,
    login: &super::dto::LoginResponse,
    return_to: Option<&str>,
) -> ApiResult<Redirect> {
    let exchange_code = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    sqlx::query(
        "INSERT INTO auth.sso_codes (code_hash, payload, expires_at)
         VALUES ($1, $2, now() + interval '2 minutes')",
    )
    .bind(refresh_hash(&exchange_code))
    .bind(serde_json::to_value(login).map_err(|_| ApiError::Internal)?)
    .execute(master_db)
    .await
    .map_err(map_db_error)?;

    let mut url = reqwest::Url::parse(frontend_callback).map_err(|_| ApiError::Internal)?;
    url.query_pairs_mut().append_pair("code", &exchange_code);
    if let Some(return_to) = return_to {
        url.query_pairs_mut().append_pair("return_to", return_to);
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

/// Provider-neutral identity extracted from a verified ID token. Owned so its
/// fields can be borrowed into the database-layer [`SsoIdentity`].
#[derive(Debug, PartialEq, Eq)]
struct ResolvedIdentity {
    /// Stable account-linking key (Entra tenant/object id, otherwise `sub`).
    subject: String,
    email: String,
    email_verified: bool,
    full_name: Option<String>,
}

/// Maps verified OIDC claims to the identity used for account linking.
///
/// `trust_email` is a deployment-level opt-in for a pinned corporate IdP whose
/// directory is authoritative for employee addresses (a single-tenant Entra
/// issuer). It must stay false for a multi-tenant/`common` issuer, where an
/// external directory could assert an arbitrary email. An explicit
/// `email_verified: false` is never upgraded, even with `trust_email`.
fn resolve_identity(claims: &IdClaims, trust_email: bool) -> ApiResult<ResolvedIdentity> {
    let email = [
        claims.email.as_deref(),
        claims.preferred_username.as_deref(),
        claims.upn.as_deref(),
    ]
    .into_iter()
    .flatten()
    .map(str::trim)
    .find(|value| value.contains('@'))
    .map(str::to_lowercase)
    .ok_or_else(|| {
        ApiError::Validation("the identity provider returned no email address".into())
    })?;

    let email_verified = match claims.email_verified {
        Some(false) => false,
        Some(true) => true,
        // Entra omits the standard claim; accept its domain-verified claim or
        // the explicit pinned-directory trust opt-in.
        None => claims.xms_edov == Some(true) || trust_email,
    };

    // Entra's oid+tid stay stable if the app registration is recreated, unlike
    // the app-specific `sub`. Other providers keep linking on `sub` unchanged.
    let subject = match (
        claims
            .oid
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty()),
        claims
            .tid
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty()),
    ) {
        (Some(oid), Some(tid)) => format!("entra:{tid}:{oid}"),
        (Some(oid), None) => format!("entra:{oid}"),
        _ => claims.sub.trim().to_owned(),
    };
    if subject.is_empty() {
        return Err(ApiError::Unauthorized);
    }

    let full_name = claims
        .name
        .as_deref()
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map(str::to_owned);

    Ok(ResolvedIdentity {
        subject,
        email,
        email_verified,
        full_name,
    })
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

#[cfg(test)]
mod tests {
    use super::*;
    use hrms_common::ApiError;

    fn claims() -> IdClaims {
        IdClaims {
            sub: "sub-123".to_owned(),
            name: Some("Ada Lovelace".to_owned()),
            ..Default::default()
        }
    }

    #[test]
    fn standard_verified_email_is_normalized_with_subject() {
        let mut c = claims();
        c.email = Some("  Ada@Example.COM ".to_owned());
        c.email_verified = Some(true);

        let identity = resolve_identity(&c, false).expect("identity");
        assert_eq!(identity.email, "ada@example.com");
        assert!(identity.email_verified);
        assert_eq!(identity.subject, "sub-123");
        assert_eq!(identity.full_name.as_deref(), Some("Ada Lovelace"));
    }

    #[test]
    fn entra_upn_fallback_is_not_verified_without_trust() {
        let mut c = claims();
        c.email = None;
        c.preferred_username = Some("ada@contoso.com".to_owned());
        c.oid = Some("oid-1".to_owned());
        c.tid = Some("tid-1".to_owned());

        let identity = resolve_identity(&c, false).expect("identity");
        assert_eq!(identity.email, "ada@contoso.com");
        assert!(
            !identity.email_verified,
            "a UPN alone must not count as a verified email"
        );
        assert_eq!(identity.subject, "entra:tid-1:oid-1");
    }

    #[test]
    fn entra_upn_is_verified_with_explicit_trust() {
        let mut c = claims();
        c.preferred_username = Some("ada@contoso.com".to_owned());

        let identity = resolve_identity(&c, true).expect("identity");
        assert!(identity.email_verified);
    }

    #[test]
    fn entra_domain_verified_claim_verifies_without_trust_flag() {
        let mut c = claims();
        c.email = Some("ada@contoso.com".to_owned());
        c.xms_edov = Some(true);

        let identity = resolve_identity(&c, false).expect("identity");
        assert!(identity.email_verified);
    }

    #[test]
    fn explicit_unverified_email_is_never_upgraded_by_trust() {
        let mut c = claims();
        c.email = Some("ada@contoso.com".to_owned());
        c.email_verified = Some(false);

        let identity = resolve_identity(&c, true).expect("identity");
        assert!(!identity.email_verified);
    }

    #[test]
    fn missing_every_email_identifier_is_rejected() {
        let c = claims();
        let error = resolve_identity(&c, false).expect_err("no email must fail");
        assert!(matches!(error, ApiError::Validation(_)));
    }

    #[test]
    fn generic_oidc_keeps_subject_even_with_entra_fields_absent() {
        let mut c = claims();
        c.email = Some("ada@example.com".to_owned());
        c.email_verified = Some(true);

        let identity = resolve_identity(&c, false).expect("identity");
        assert_eq!(identity.subject, "sub-123");
    }

    #[test]
    fn entra_object_id_without_tenant_is_still_namespaced() {
        let mut c = claims();
        c.email = Some("ada@contoso.com".to_owned());
        c.oid = Some("oid-only".to_owned());

        let identity = resolve_identity(&c, false).expect("identity");
        assert_eq!(identity.subject, "entra:oid-only");
    }

    #[test]
    fn blank_name_becomes_none_and_blank_subject_is_rejected() {
        let mut c = claims();
        c.email = Some("ada@example.com".to_owned());
        c.email_verified = Some(true);
        c.name = Some("   ".to_owned());
        c.sub = "   ".to_owned();

        let error = resolve_identity(&c, false).expect_err("blank subject must fail");
        assert!(matches!(error, ApiError::Unauthorized));

        c.sub = "sub-123".to_owned();
        let identity = resolve_identity(&c, false).expect("identity");
        assert_eq!(identity.full_name, None);
    }

    #[test]
    fn standard_email_takes_precedence_over_upn() {
        let mut c = claims();
        c.email = Some("primary@example.com".to_owned());
        c.preferred_username = Some("upn@contoso.com".to_owned());

        let identity = resolve_identity(&c, false).expect("identity");
        assert_eq!(identity.email, "primary@example.com");
    }
}
