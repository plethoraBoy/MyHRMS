//! SAML 2.0 single sign-on (SP-initiated, HTTP-POST assertion profile).
//!
//! Flow: `/saml/login` creates a one-time handshake row in `auth.sso_states`
//! (the same table the OIDC flow uses; the row's `nonce` column holds the
//! AuthnRequest ID), redirects the browser to the IdP with a deflated
//! AuthnRequest, and the IdP posts a signed SAMLResponse back to `/saml/acs`.
//! The ACS verifies the XML signature against the configured IdP
//! certificate, validates the assertion (issuer, audience, conditions,
//! subject confirmation, InResponseTo, recipient), links or provisions the
//! tenant account, and hands the browser a one-time code exactly like the
//! OIDC callback. `/api/v1/auth/sso/exchange` trades that code for the normal
//! session response, so tokens never appear in a URL.
//!
//! Configuration (all read per request, like the OIDC flow):
//! - `SAML_ENABLED=1` turns the feature on.
//! - `SAML_ENTITY_ID` is this SP's entity ID (also the expected audience).
//! - `SAML_IDP_SSO_URL` is the IdP's SSO endpoint (HTTP-Redirect binding).
//! - `SAML_IDP_CERT` is the IdP signing certificate, PEM encoded (an X.509
//!   certificate or a bare RSA public key).
//! - `SAML_EMAIL_ATTRIBUTE` names the assertion attribute carrying the email;
//!   unset or `NameID` uses the subject's NameID.
//!
//! Optional settings: `SAML_ACS_URL` (public ACS URL; derived from the
//! request when unset), `SAML_FRONTEND_CALLBACK`, `SAML_DEFAULT_ROLE`,
//! `SAML_AUTO_PROVISION`, `SAML_CLOCK_SKEW_SECONDS`.
//!
//! When SAML is not enabled or required configuration is missing, every
//! endpoint answers 503 `SAML_NOT_CONFIGURED` - never a fake login.
//!
//! Limitations: no IdP-initiated flow (the tenant comes from RelayState), no
//! signed AuthnRequests (no SP key is configured), no encrypted assertions,
//! no single logout. Only RSA signatures (SHA-256/384/512) with exclusive or
//! inclusive C14N are accepted; unsigned or unverifiable assertions are
//! always rejected.

mod c14n;
mod codec;
mod signature;
mod xml;

use axum::Form;
use axum::Router;
use axum::extract::{Extension, Query};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Redirect, Response};
use axum::routing::{get, post};
use chrono::{DateTime, NaiveDateTime, Utc};
use hrms_common::{ApiError, ApiResult, non_empty};
use hrms_database::{Db, map_db_error, pool_for_tenant};
use hrms_security::JwtConfig;
use jsonwebtoken::DecodingKey;
use serde::Deserialize;
use uuid::Uuid;

use super::refresh_hash;
use super::session::complete_login;
use super::sso::{hand_off, safe_return_to};
use super::sso_identity::{Provisioning, SsoIdentity, resolve_user};
use c14n::escape_attr;
use codec::{b64_decode, b64_encode, deflate_stored};

pub(super) const SAML_PROTOCOL_NS: &str = "urn:oasis:names:tc:SAML:2.0:protocol";
pub(super) const SAML_ASSERTION_NS: &str = "urn:oasis:names:tc:SAML:2.0:assertion";

const STATUS_SUCCESS: &str = "urn:oasis:names:tc:SAML:2.0:status:Success";
const NAMEID_TRANSIENT: &str = "urn:oasis:names:tc:SAML:2.0:nameid-format:transient";
const DEFAULT_FRONTEND_CALLBACK: &str = "http://localhost:3000/sso/callback";
const DEFAULT_CLOCK_SKEW_SECONDS: i64 = 120;

#[derive(Clone)]
struct SamlConfig {
    entity_id: String,
    idp_sso_url: String,
    idp_cert_pem: String,
    /// Attribute carrying the email; `None` reads the subject NameID.
    email_attribute: Option<String>,
    /// Public ACS URL advertised in metadata; derived from the request when
    /// unset.
    acs_url: Option<String>,
    frontend_callback: String,
    default_role: String,
    auto_provision: bool,
    clock_skew_seconds: i64,
}

fn env_value(key: &str) -> Option<String> {
    std::env::var(key)
        .ok()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}

fn enabled() -> bool {
    matches!(
        std::env::var("SAML_ENABLED").as_deref(),
        Ok("1") | Ok("true") | Ok("TRUE")
    )
}

/// `None` when SAML is disabled or a required value is missing: the caller
/// answers 503 instead of pretending a login happened.
fn config() -> Option<SamlConfig> {
    if !enabled() {
        return None;
    }
    Some(SamlConfig {
        entity_id: env_value("SAML_ENTITY_ID")?,
        idp_sso_url: env_value("SAML_IDP_SSO_URL")?,
        idp_cert_pem: env_value("SAML_IDP_CERT")?,
        email_attribute: env_value("SAML_EMAIL_ATTRIBUTE").filter(|value| value != "NameID"),
        acs_url: env_value("SAML_ACS_URL"),
        frontend_callback: env_value("SAML_FRONTEND_CALLBACK")
            .unwrap_or_else(|| DEFAULT_FRONTEND_CALLBACK.into()),
        default_role: env_value("SAML_DEFAULT_ROLE").unwrap_or_else(|| "employee".into()),
        auto_provision: !matches!(
            std::env::var("SAML_AUTO_PROVISION").as_deref(),
            Ok("0") | Ok("false") | Ok("FALSE")
        ),
        clock_skew_seconds: env_value("SAML_CLOCK_SKEW_SECONDS")
            .and_then(|value| value.parse().ok())
            .unwrap_or(DEFAULT_CLOCK_SKEW_SECONDS),
    })
}

/// Documented answer for a deployment without (complete) SAML settings.
fn not_configured() -> Response {
    (
        StatusCode::SERVICE_UNAVAILABLE,
        axum::Json(serde_json::json!({
            "error": {
                "code": "SAML_NOT_CONFIGURED",
                "message": "SAML single sign-on is not configured on this deployment"
            }
        })),
    )
        .into_response()
}

pub fn routes() -> Router {
    Router::new()
        .route("/api/v1/auth/saml/metadata", get(saml_metadata))
        .route(
            "/api/v1/auth/saml/login",
            get(saml_login_get).post(saml_login_post),
        )
        .route("/api/v1/auth/saml/acs", post(saml_acs))
}

fn header_str<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|value| value.to_str().ok())
}

/// Public ACS URL: configured explicitly, otherwise derived from the
/// gateway's forwarded headers (or the direct Host header in development).
fn acs_url(cfg: &SamlConfig, headers: &HeaderMap) -> String {
    if let Some(url) = &cfg.acs_url {
        return url.trim_end_matches('/').to_owned();
    }
    let proto = header_str(headers, "x-forwarded-proto").unwrap_or("http");
    let host = header_str(headers, "x-forwarded-host")
        .or_else(|| header_str(headers, "host"))
        .unwrap_or("localhost");
    format!(
        "{}://{}/api/v1/auth/saml/acs",
        proto.trim_end_matches("://"),
        host
    )
}

fn comparable_url(url: &str) -> &str {
    url.trim().trim_end_matches('/')
}

async fn saml_metadata(headers: HeaderMap) -> Response {
    let Some(cfg) = config() else {
        return not_configured();
    };
    let acs = acs_url(&cfg, &headers);
    let body = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="{entity}">
  <md:SPSSODescriptor AuthnRequestsSigned="false" WantAssertionsSigned="true" protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">
    <md:NameIDFormat>urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress</md:NameIDFormat>
    <md:AssertionConsumerService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="{acs}" index="0" isDefault="true"/>
  </md:SPSSODescriptor>
</md:EntityDescriptor>"#,
        entity = escape_attr(&cfg.entity_id),
        acs = escape_attr(&acs),
    );
    (
        [(header::CONTENT_TYPE, "application/samlmetadata+xml")],
        body,
    )
        .into_response()
}

#[derive(Deserialize)]
struct LoginParams {
    tenant_slug: String,
    return_to: Option<String>,
}

async fn saml_login_get(
    Extension(db): Extension<Db>,
    headers: HeaderMap,
    Query(params): Query<LoginParams>,
) -> ApiResult<Response> {
    start_login(&db, &headers, params).await
}

async fn saml_login_post(
    Extension(db): Extension<Db>,
    headers: HeaderMap,
    Form(params): Form<LoginParams>,
) -> ApiResult<Response> {
    start_login(&db, &headers, params).await
}

async fn start_login(db: &Db, headers: &HeaderMap, params: LoginParams) -> ApiResult<Response> {
    let Some(cfg) = config() else {
        return Ok(not_configured());
    };
    let tenant_slug = non_empty(&params.tenant_slug, "tenant_slug")?;
    let tenant_id = active_tenant(db, &tenant_slug).await?;
    let tenant_db = pool_for_tenant(db, tenant_id, 5).await?;
    super::enforce_ip_allowlist(&tenant_db, tenant_id, headers).await?;

    let request_id = format!("_{}", Uuid::new_v4().simple());
    let state = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    // Same single-use handshake table as the OIDC flow; `nonce` carries the
    // AuthnRequest ID so the ACS can require InResponseTo to match it.
    sqlx::query(
        "INSERT INTO auth.sso_states (state_hash, tenant_slug, nonce, return_to, expires_at)
         VALUES ($1, $2, $3, $4, now() + interval '10 minutes')",
    )
    .bind(refresh_hash(&state))
    .bind(&tenant_slug)
    .bind(&request_id)
    .bind(safe_return_to(params.return_to))
    .execute(db)
    .await
    .map_err(map_db_error)?;

    let acs = acs_url(&cfg, headers);
    let issue_instant = Utc::now().format("%Y-%m-%dT%H:%M:%SZ");
    let request = format!(
        r#"<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="{request_id}" Version="2.0" IssueInstant="{issue_instant}" Destination="{destination}" AssertionConsumerServiceURL="{acs}" ProtocolBinding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST"><saml:Issuer>{issuer}</saml:Issuer></samlp:AuthnRequest>"#,
        destination = escape_attr(&cfg.idp_sso_url),
        acs = escape_attr(&acs),
        issuer = escape_attr(&cfg.entity_id),
    );
    let encoded = b64_encode(&deflate_stored(request.as_bytes()));
    let mut url = reqwest::Url::parse(&cfg.idp_sso_url).map_err(|_| ApiError::Internal)?;
    url.query_pairs_mut()
        .append_pair("SAMLRequest", &encoded)
        .append_pair("RelayState", &state);
    Ok(Redirect::to(url.as_str()).into_response())
}

async fn active_tenant(db: &Db, slug: &str) -> ApiResult<Uuid> {
    sqlx::query_scalar("SELECT id FROM org.tenants WHERE slug = $1 AND status = 'active'")
        .bind(slug)
        .fetch_optional(db)
        .await
        .map_err(map_db_error)?
        .ok_or(ApiError::NotFound)
}

#[derive(Deserialize)]
struct AcsForm {
    #[serde(rename = "SAMLResponse")]
    saml_response: String,
    #[serde(rename = "RelayState")]
    relay_state: Option<String>,
}

async fn saml_acs(
    Extension(db): Extension<Db>,
    Extension(jwt): Extension<JwtConfig>,
    headers: HeaderMap,
    Form(form): Form<AcsForm>,
) -> ApiResult<Response> {
    let Some(cfg) = config() else {
        return Ok(not_configured());
    };
    let (tenant_slug, request_id, return_to) =
        consume_state(&db, form.relay_state.as_deref()).await?;
    let tenant_id = active_tenant(&db, &tenant_slug).await?;
    let tenant_db = pool_for_tenant(&db, tenant_id, 5).await?;
    super::enforce_ip_allowlist(&tenant_db, tenant_id, &headers).await?;

    let key = match signature::decoding_key(&cfg.idp_cert_pem) {
        Ok(key) => key,
        Err(error) => {
            tracing::error!(%error, "the configured SAML IdP certificate is unusable");
            return Ok(not_configured());
        }
    };
    let acs = acs_url(&cfg, &headers);
    let identity = parse_signed_response(&form.saml_response, &key, &request_id, &cfg, &acs)?;

    let user_id = resolve_user(
        &tenant_db,
        tenant_id,
        &SsoIdentity {
            subject: identity.subject.as_deref(),
            email: &identity.email,
            email_verified: true,
            full_name: None,
        },
        &Provisioning {
            default_role: &cfg.default_role,
            auto_provision: cfg.auto_provision,
        },
    )
    .await?;
    let login = complete_login(&tenant_db, &jwt, &tenant_slug, user_id).await?;
    Ok(
        hand_off(&db, &cfg.frontend_callback, &login, return_to.as_deref())
            .await?
            .into_response(),
    )
}

/// Single use: the UPDATE consumes the row atomically (same as OIDC).
async fn consume_state(
    db: &Db,
    relay_state: Option<&str>,
) -> ApiResult<(String, String, Option<String>)> {
    let relay_state = relay_state
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or(ApiError::Unauthorized)?;
    let row: Option<(String, String, Option<String>)> = sqlx::query_as(
        "UPDATE auth.sso_states SET used_at = now()
         WHERE state_hash = $1 AND used_at IS NULL AND expires_at > now()
         RETURNING tenant_slug, nonce, return_to",
    )
    .bind(refresh_hash(relay_state))
    .fetch_optional(db)
    .await
    .map_err(map_db_error)?;
    row.ok_or(ApiError::Unauthorized)
}

/// What the signed assertion says about the user.
struct ParsedIdentity {
    subject: Option<String>,
    email: String,
}

fn reject(reason: &'static str) -> ApiError {
    tracing::warn!(reason, "SAML response rejected");
    ApiError::Unauthorized
}

/// Parses and fully validates a SAMLResponse: signature first, then the
/// assertion's issuer, status, audience, conditions, subject confirmation and
/// email. Any failure is a generic 401.
fn parse_signed_response(
    encoded: &str,
    key: &DecodingKey,
    request_id: &str,
    cfg: &SamlConfig,
    acs: &str,
) -> ApiResult<ParsedIdentity> {
    let raw = b64_decode(encoded).map_err(|_| reject("the SAMLResponse is not valid base64"))?;
    let text = std::str::from_utf8(&raw).map_err(|_| reject("the SAMLResponse is not UTF-8"))?;
    let response = xml::parse(text).map_err(|error| {
        tracing::warn!(%error, "the SAMLResponse is not valid XML");
        ApiError::Unauthorized
    })?;
    if response.ns.as_deref() != Some(SAML_PROTOCOL_NS) || response.local != "Response" {
        return Err(reject("the root element is not a SAML Response"));
    }
    if response.attr("Version") != Some("2.0") {
        return Err(reject("unsupported SAML version"));
    }

    let verified = signature::verify_enveloped_signatures(&response, SAML_ASSERTION_NS, key)
        .map_err(|error| {
            tracing::warn!(%error, "the SAMLResponse signature was rejected");
            ApiError::Unauthorized
        })?;

    let status = response
        .find_child(SAML_PROTOCOL_NS, "Status")
        .ok_or_else(|| reject("the SAMLResponse has no Status"))?;
    let status_code = status
        .find_child(SAML_PROTOCOL_NS, "StatusCode")
        .and_then(|element| element.attr("Value"))
        .ok_or_else(|| reject("the SAMLResponse has no StatusCode"))?;
    if status_code != STATUS_SUCCESS {
        return Err(reject(
            "the identity provider did not return a success status",
        ));
    }

    let mut assertions: Vec<&xml::Element> = response
        .find_children(SAML_ASSERTION_NS, "Assertion")
        .collect();
    if assertions.len() != 1 {
        return Err(reject("expected exactly one assertion"));
    }
    let assertion = assertions.pop().expect("checked exactly one");
    if !verified.covers(assertion.seq) {
        return Err(reject(
            "the assertion is not covered by a verified signature",
        ));
    }
    if assertion.attr("Version") != Some("2.0") {
        return Err(reject("unsupported SAML assertion version"));
    }

    let response_issuer = response
        .find_child(SAML_ASSERTION_NS, "Issuer")
        .map(|element| element.text().trim().to_owned())
        .filter(|issuer| !issuer.is_empty());
    let assertion_issuer = assertion
        .find_child(SAML_ASSERTION_NS, "Issuer")
        .map(|element| element.text().trim().to_owned())
        .filter(|issuer| !issuer.is_empty());
    match (&response_issuer, &assertion_issuer) {
        (Some(response_issuer), Some(assertion_issuer)) if response_issuer == assertion_issuer => {}
        _ => return Err(reject("missing or mismatched Issuer")),
    }

    if let Some(destination) = response.attr("Destination")
        && comparable_url(destination) != comparable_url(acs)
    {
        return Err(reject("the Destination does not match this ACS"));
    }

    let now = Utc::now();
    let skew = chrono::Duration::seconds(cfg.clock_skew_seconds);

    let conditions = assertion
        .find_child(SAML_ASSERTION_NS, "Conditions")
        .ok_or_else(|| reject("the assertion has no Conditions"))?;
    check_time_window(conditions, now, skew)?;
    let mut audience_ok = false;
    for restriction in conditions.find_children(SAML_ASSERTION_NS, "AudienceRestriction") {
        for audience in restriction.find_children(SAML_ASSERTION_NS, "Audience") {
            if audience.text().trim() == cfg.entity_id {
                audience_ok = true;
            }
        }
    }
    if !audience_ok {
        return Err(reject("the assertion is not addressed to this SP"));
    }

    let subject = assertion
        .find_child(SAML_ASSERTION_NS, "Subject")
        .ok_or_else(|| reject("the assertion has no Subject"))?;
    let name_id_element = subject
        .find_child(SAML_ASSERTION_NS, "NameID")
        .ok_or_else(|| reject("the Subject has no NameID"))?;
    let name_id = name_id_element.text().trim().to_owned();
    if name_id.is_empty() {
        return Err(reject("the NameID is empty"));
    }
    let name_id_format = name_id_element.attr("Format").unwrap_or("");

    let confirmation_data = subject
        .children_elements()
        .filter(|element| element.local == "SubjectConfirmation")
        .filter_map(|element| element.find_child(SAML_ASSERTION_NS, "SubjectConfirmationData"))
        .next()
        .ok_or_else(|| reject("the Subject has no confirmation data"))?;

    let response_in_response_to = response.attr("InResponseTo");
    let data_in_response_to = confirmation_data.attr("InResponseTo");
    if response_in_response_to.is_some() && response_in_response_to != Some(request_id) {
        return Err(reject(
            "the Response InResponseTo does not match the request",
        ));
    }
    if data_in_response_to.is_some() && data_in_response_to != Some(request_id) {
        return Err(reject(
            "the SubjectConfirmation InResponseTo does not match the request",
        ));
    }
    if response_in_response_to.is_none() && data_in_response_to.is_none() {
        return Err(reject("the SAMLResponse is not tied to a request"));
    }
    if let Some(recipient) = confirmation_data.attr("Recipient")
        && comparable_url(recipient) != comparable_url(acs)
    {
        return Err(reject("the Recipient does not match this ACS"));
    }
    let not_on_or_after = confirmation_data
        .attr("NotOnOrAfter")
        .ok_or_else(|| reject("the confirmation data has no NotOnOrAfter"))?;
    check_expiry(not_on_or_after, now, skew)?;
    if let Some(not_before) = confirmation_data.attr("NotBefore") {
        check_not_before(not_before, now, skew)?;
    }

    let email = match cfg.email_attribute.as_deref() {
        None => name_id.clone(),
        Some(attribute_name) => assertion
            .find_child(SAML_ASSERTION_NS, "AttributeStatement")
            .and_then(|statement| {
                statement
                    .find_children(SAML_ASSERTION_NS, "Attribute")
                    .find(|attribute| attribute.attr("Name") == Some(attribute_name))
            })
            .and_then(|attribute| attribute.find_child(SAML_ASSERTION_NS, "AttributeValue"))
            .map(|value| value.text().trim().to_owned())
            .filter(|value| !value.is_empty())
            .ok_or_else(|| reject("the configured email attribute is missing"))?,
    };
    if !email.contains('@') {
        return Err(reject("the assertion carries no email address"));
    }
    let email = email.to_lowercase();

    let subject = if name_id_format == NAMEID_TRANSIENT {
        None
    } else {
        Some(name_id)
    };
    Ok(ParsedIdentity { subject, email })
}

fn parse_saml_time(value: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(value)
        .ok()
        .map(|time| time.with_timezone(&Utc))
        .or_else(|| {
            NaiveDateTime::parse_from_str(value, "%Y-%m-%dT%H:%M:%S")
                .ok()
                .map(|time| time.and_utc())
        })
}

fn check_time_window(
    element: &xml::Element,
    now: DateTime<Utc>,
    skew: chrono::Duration,
) -> ApiResult<()> {
    if let Some(not_before) = element.attr("NotBefore") {
        check_not_before(not_before, now, skew)?;
    }
    if let Some(not_on_or_after) = element.attr("NotOnOrAfter") {
        check_expiry(not_on_or_after, now, skew)?;
    }
    Ok(())
}

fn check_not_before(value: &str, now: DateTime<Utc>, skew: chrono::Duration) -> ApiResult<()> {
    let not_before = parse_saml_time(value).ok_or_else(|| reject("invalid NotBefore timestamp"))?;
    if now + skew < not_before {
        return Err(reject("the assertion is not valid yet"));
    }
    Ok(())
}

fn check_expiry(value: &str, now: DateTime<Utc>, skew: chrono::Duration) -> ApiResult<()> {
    let not_on_or_after =
        parse_saml_time(value).ok_or_else(|| reject("invalid NotOnOrAfter timestamp"))?;
    if now - skew >= not_on_or_after {
        return Err(reject("the assertion has expired"));
    }
    Ok(())
}

#[cfg(test)]
mod tests;
