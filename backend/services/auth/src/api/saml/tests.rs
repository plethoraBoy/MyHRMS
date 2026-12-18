//! Tests for the SAML endpoints: configuration gating, metadata, the login
//! handshake, signature verification and session issuance. Database-backed
//! cases need DATABASE_URL, like the rest of the service's tests. Env-var
//! based configuration is process wide, so those tests serialize on one
//! async lock.
//!
//! The PEM fixtures under `tests/fixtures` are throwaway keys generated for
//! these tests only; the "externally signed" assertion fixture was produced
//! by .NET's SignedXml so interoperability is checked against a different
//! implementation, not only our own signer.

use super::*;
use crate::api::saml::c14n::{Mode as C14nMode, canonicalize};
use crate::api::saml::codec::b64_encode;
use crate::api::saml::signature::DSIG_NS;
use crate::api::saml::xml;
use axum::body::{Body, to_bytes};
use axum::http::Request;
use jsonwebtoken::{Algorithm, EncodingKey};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use tower::ServiceExt;

const IDP_CERT: &str = include_str!("../../../tests/fixtures/saml_idp_cert.pem");
const IDP_KEY: &str = include_str!("../../../tests/fixtures/saml_idp_key.pem");
const OTHER_KEY: &str = include_str!("../../../tests/fixtures/saml_other_key.pem");
const ENTITY_ID: &str = "urn:myhrms:test";
const IDP_SSO_URL: &str = "https://idp.test/sso";
const IDP_ISSUER: &str = "https://idp.test/metadata";
const FRONTEND_CALLBACK: &str = "http://frontend.test/sso/callback";
const ACS_URL: &str = "http://auth.test/api/v1/auth/saml/acs";

const SAML_ENV: &[&str] = &[
    "SAML_ENABLED",
    "SAML_ENTITY_ID",
    "SAML_IDP_SSO_URL",
    "SAML_IDP_CERT",
    "SAML_EMAIL_ATTRIBUTE",
    "SAML_ACS_URL",
    "SAML_FRONTEND_CALLBACK",
    "SAML_DEFAULT_ROLE",
    "SAML_AUTO_PROVISION",
    "SAML_CLOCK_SKEW_SECONDS",
];

static ENV_LOCK: std::sync::OnceLock<tokio::sync::Mutex<()>> = std::sync::OnceLock::new();

async fn env_lock() -> tokio::sync::MutexGuard<'static, ()> {
    ENV_LOCK
        .get_or_init(|| tokio::sync::Mutex::new(()))
        .lock()
        .await
}

fn clear_saml_env() {
    // SAFETY: every caller holds ENV_LOCK, so no test reads these variables
    // concurrently.
    unsafe {
        for key in SAML_ENV {
            std::env::remove_var(key);
        }
    }
}

fn set_saml_env() {
    // SAFETY: every caller holds ENV_LOCK, so no test reads these variables
    // concurrently.
    unsafe {
        std::env::set_var("SAML_ENABLED", "1");
        std::env::set_var("SAML_ENTITY_ID", ENTITY_ID);
        std::env::set_var("SAML_IDP_SSO_URL", IDP_SSO_URL);
        std::env::set_var("SAML_IDP_CERT", IDP_CERT);
        std::env::set_var("SAML_FRONTEND_CALLBACK", FRONTEND_CALLBACK);
        std::env::set_var("SAML_DEFAULT_ROLE", "employee");
        std::env::set_var("SAML_AUTO_PROVISION", "1");
    }
}

/// Clears the SAML variables when the test ends, before ENV_LOCK is released.
struct EnvGuard;

impl Drop for EnvGuard {
    fn drop(&mut self) {
        clear_saml_env();
    }
}

fn app(db: PgPool) -> Router {
    crate::api::router(
        db,
        JwtConfig {
            secret: "integration-test-secret-at-least-32b".into(),
            issuer: "hrms-test".into(),
        },
        "integration-internal-token".into(),
    )
}

async fn seed_tenant(db: &PgPool, slug: &str) -> Uuid {
    sqlx::query_scalar("INSERT INTO org.tenants (name, slug) VALUES ($1, $1) RETURNING id")
        .bind(slug)
        .fetch_one(db)
        .await
        .unwrap()
}

async fn seed_user(db: &PgPool, tenant: Uuid, email: &str, roles: &[&str]) -> Uuid {
    let hash = hrms_security::hash_password("correct-password-123").unwrap();
    let user: Uuid = sqlx::query_scalar(
        "INSERT INTO auth.users (tenant_id, email, full_name, password_hash) VALUES ($1,$2,$3,$4) RETURNING id",
    )
    .bind(tenant)
    .bind(email)
    .bind("Test User")
    .bind(hash)
    .fetch_one(db)
    .await
    .unwrap();
    for role in roles {
        sqlx::query(
            "INSERT INTO auth.user_roles (user_id, role_id)
             SELECT $1, id FROM auth.roles WHERE name = $2 AND tenant_id IS NULL",
        )
        .bind(user)
        .bind(role)
        .execute(db)
        .await
        .unwrap();
    }
    user
}

struct Reply {
    status: StatusCode,
    headers: HeaderMap,
    body: Vec<u8>,
}

impl Reply {
    fn location(&self) -> String {
        self.headers
            .get("location")
            .unwrap()
            .to_str()
            .unwrap()
            .to_owned()
    }

    fn json(&self) -> serde_json::Value {
        serde_json::from_slice(&self.body).unwrap_or(serde_json::Value::Null)
    }

    fn text(&self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
    }
}

async fn send(app: Router, request: Request<Body>) -> Reply {
    let response = app.oneshot(request).await.unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let body = to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap()
        .to_vec();
    Reply {
        status,
        headers,
        body,
    }
}

fn get(uri: &str) -> Request<Body> {
    Request::builder()
        .uri(uri)
        .header("host", "auth.test")
        .body(Body::empty())
        .unwrap()
}

fn percent_encode(value: &str) -> String {
    let mut out = String::new();
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char)
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

fn post_form(uri: &str, pairs: &[(&str, &str)]) -> Request<Body> {
    let body = pairs
        .iter()
        .map(|(key, value)| format!("{}={}", percent_encode(key), percent_encode(value)))
        .collect::<Vec<_>>()
        .join("&");
    Request::builder()
        .method("POST")
        .uri(uri)
        .header("host", "auth.test")
        .header("content-type", "application/x-www-form-urlencoded")
        .body(Body::from(body))
        .unwrap()
}

fn post_json(uri: &str, value: &serde_json::Value) -> Request<Body> {
    Request::builder()
        .method("POST")
        .uri(uri)
        .header("host", "auth.test")
        .header("content-type", "application/json")
        .body(Body::from(value.to_string()))
        .unwrap()
}

fn authn_request_id(request_xml: &str) -> String {
    let start = request_xml.find("ID=\"").expect("AuthnRequest has an ID") + 4;
    let end = request_xml[start..].find('"').unwrap() + start;
    request_xml[start..end].to_owned()
}

fn query_param(url: &str, name: &str) -> String {
    reqwest::Url::parse(url)
        .unwrap()
        .query_pairs()
        .find(|(key, _)| key == name)
        .map(|(_, value)| value.into_owned())
        .unwrap_or_else(|| panic!("{name} missing from {url}"))
}

struct ResponseOptions<'a> {
    assertion_id: &'a str,
    email: &'a str,
    in_response_to: &'a str,
    audience: &'a str,
    recipient: &'a str,
    signed: bool,
    signing_key: &'a str,
    tamper_after_signing: bool,
    expired: bool,
    /// Optional SAML attribute (name, value) added to the assertion.
    attribute: Option<(&'a str, &'a str)>,
}

impl<'a> ResponseOptions<'a> {
    fn valid(assertion_id: &'a str, email: &'a str, in_response_to: &'a str) -> Self {
        Self {
            assertion_id,
            email,
            in_response_to,
            audience: ENTITY_ID,
            recipient: ACS_URL,
            signed: true,
            signing_key: IDP_KEY,
            tamper_after_signing: false,
            expired: false,
            attribute: None,
        }
    }
}

/// Builds a SAMLResponse whose assertion carries a real enveloped XMLDSig
/// signature (exclusive C14N, RSA-SHA256), so verification is exercised end
/// to end rather than against a hand-written digest.
fn build_response(options: &ResponseOptions<'_>) -> String {
    let unsigned = render_response(options, "", "");
    if !options.signed {
        return unsigned;
    }
    let parsed = xml::parse(&unsigned).unwrap();
    let assertion = parsed.find_child(SAML_ASSERTION_NS, "Assertion").unwrap();
    let signature = assertion.find_child(DSIG_NS, "Signature").unwrap();
    let canonical = canonicalize(assertion, &C14nMode::exclusive(), Some(signature.seq));
    let digest = b64_encode(&Sha256::digest(canonical.as_bytes()));

    let with_digest = render_response(options, &digest, "");
    let parsed = xml::parse(&with_digest).unwrap();
    let signed_info = parsed
        .find_child(SAML_ASSERTION_NS, "Assertion")
        .unwrap()
        .find_child(DSIG_NS, "Signature")
        .unwrap()
        .find_child(DSIG_NS, "SignedInfo")
        .unwrap();
    let signed_info_c14n = canonicalize(signed_info, &C14nMode::exclusive(), None);
    let signature = jsonwebtoken::crypto::sign(
        signed_info_c14n.as_bytes(),
        &EncodingKey::from_rsa_pem(options.signing_key.as_bytes()).unwrap(),
        Algorithm::RS256,
    )
    .unwrap();
    let signature = signature.replace('-', "+").replace('_', "/");

    let signed = render_response(options, &digest, &signature);
    if options.tamper_after_signing {
        signed.replacen(options.email, "attacker@evil.test", 1)
    } else {
        signed
    }
}

fn render_response(options: &ResponseOptions<'_>, digest: &str, signature_value: &str) -> String {
    let now = Utc::now();
    let issue_instant = now.format("%Y-%m-%dT%H:%M:%SZ");
    let not_before = (now - chrono::Duration::minutes(1)).format("%Y-%m-%dT%H:%M:%SZ");
    let not_on_or_after = if options.expired {
        (now - chrono::Duration::minutes(10))
            .format("%Y-%m-%dT%H:%M:%SZ")
            .to_string()
    } else {
        (now + chrono::Duration::minutes(5))
            .format("%Y-%m-%dT%H:%M:%SZ")
            .to_string()
    };
    let attribute_statement = match options.attribute {
        Some((name, value)) => format!(
            r#"<saml:AttributeStatement><saml:Attribute Name="{name}"><saml:AttributeValue>{value}</saml:AttributeValue></saml:Attribute></saml:AttributeStatement>"#
        ),
        None => String::new(),
    };
    let signature = if options.signed {
        format!(
            r##"<ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#"><ds:SignedInfo><ds:CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/><ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/><ds:Reference URI="#{id}"><ds:Transforms><ds:Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"/><ds:Transform Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/></ds:Transforms><ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/><ds:DigestValue>{digest}</ds:DigestValue></ds:Reference></ds:SignedInfo><ds:SignatureValue>{signature_value}</ds:SignatureValue><ds:KeyInfo><ds:X509Data><ds:X509Certificate>ignored</ds:X509Certificate></ds:X509Data></ds:KeyInfo></ds:Signature>"##,
            id = options.assertion_id,
        )
    } else {
        String::new()
    };
    format!(
        r#"<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_response" Version="2.0" IssueInstant="{issue_instant}" Destination="{recipient}"><saml:Issuer>{IDP_ISSUER}</saml:Issuer><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status><saml:Assertion ID="{assertion_id}" Version="2.0" IssueInstant="{issue_instant}"><saml:Issuer>{IDP_ISSUER}</saml:Issuer><saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">{email}</saml:NameID><saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData InResponseTo="{in_response_to}" NotOnOrAfter="{not_on_or_after}" Recipient="{recipient}"/></saml:SubjectConfirmation></saml:Subject><saml:Conditions NotBefore="{not_before}" NotOnOrAfter="{not_on_or_after}"><saml:AudienceRestriction><saml:Audience>{audience}</saml:Audience></saml:AudienceRestriction></saml:Conditions><saml:AuthnStatement AuthnInstant="{issue_instant}"><saml:AuthnContext><saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:Password</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement>{attribute_statement}{signature}</saml:Assertion></samlp:Response>"#,
        recipient = options.recipient,
        assertion_id = options.assertion_id,
        email = options.email,
        in_response_to = options.in_response_to,
        not_on_or_after = not_on_or_after,
        not_before = not_before,
        audience = options.audience,
    )
}

/// Inflates the stored-block DEFLATE stream `deflate_stored` produces.
fn inflate_stored(mut stream: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    loop {
        let header = stream[0];
        let len = u16::from_le_bytes([stream[1], stream[2]]) as usize;
        out.extend_from_slice(&stream[5..5 + len]);
        stream = &stream[5 + len..];
        if header & 1 == 1 {
            return out;
        }
    }
}

/// Starts a login and returns (RelayState, AuthnRequest ID).
async fn start_login(app: &Router) -> (String, String) {
    let reply = send(
        app.clone(),
        get("/api/v1/auth/saml/login?tenant_slug=acme&return_to=%2Fdashboard"),
    )
    .await;
    assert!(reply.status.is_redirection(), "{}", reply.text());
    let location = reply.location();
    assert!(location.starts_with(IDP_SSO_URL), "{location}");
    let relay_state = query_param(&location, "RelayState");
    let encoded = query_param(&location, "SAMLRequest");
    let decoded = inflate_stored(&b64_decode(&encoded).unwrap());
    let request_xml = String::from_utf8(decoded).unwrap();
    assert!(request_xml.contains("<samlp:AuthnRequest"), "{request_xml}");
    assert!(request_xml.contains(ENTITY_ID), "{request_xml}");
    assert!(request_xml.contains(ACS_URL), "{request_xml}");
    (relay_state, authn_request_id(&request_xml))
}

async fn post_acs(app: &Router, saml_response: &str, relay_state: &str) -> Reply {
    send(
        app.clone(),
        post_form(
            "/api/v1/auth/saml/acs",
            &[
                ("SAMLResponse", &b64_encode(saml_response.as_bytes())),
                ("RelayState", relay_state),
            ],
        ),
    )
    .await
}

#[test]
fn verifies_a_signature_produced_by_an_external_implementation() {
    // Signed by .NET's SignedXml (exclusive C14N, RSA-SHA256) with the
    // fixture key, so this does not merely round-trip our own signer.
    let fixture = include_str!("../../../tests/fixtures/saml_signed_assertion.xml");
    let wrapped = format!(
        r#"<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol">{fixture}</samlp:Response>"#
    );
    let response = xml::parse(&wrapped).unwrap();
    let key = signature::decoding_key(IDP_CERT).unwrap();
    let verified =
        signature::verify_enveloped_signatures(&response, SAML_ASSERTION_NS, &key).unwrap();
    assert!(!verified.response);
    assert_eq!(verified.assertions.len(), 1);

    let tampered = wrapped.replace("interop@acme.test", "attacker@evil.test");
    let response = xml::parse(&tampered).unwrap();
    assert!(signature::verify_enveloped_signatures(&response, SAML_ASSERTION_NS, &key).is_err());
}

#[test]
fn rejects_a_response_with_an_injected_second_assertion() {
    let options = ResponseOptions::valid("_assertion-wrap", "alice@acme.test", "_request-1");
    let signed = build_response(&options);
    let cfg = SamlConfig {
        entity_id: ENTITY_ID.into(),
        idp_sso_url: IDP_SSO_URL.into(),
        idp_cert_pem: IDP_CERT.into(),
        email_attribute: None,
        acs_url: Some(ACS_URL.into()),
        frontend_callback: FRONTEND_CALLBACK.into(),
        default_role: "employee".into(),
        auto_provision: true,
        clock_skew_seconds: 120,
    };
    let key = signature::decoding_key(IDP_CERT).unwrap();

    // The signed assertion is untouched; an unsigned one is injected next to
    // it (signature-wrapping). Exactly-one-assertion rejects it.
    let evil = r#"<saml:Assertion ID="_evil" Version="2.0"><saml:Issuer>https://idp.test/metadata</saml:Issuer><saml:Subject><saml:NameID>attacker@evil.test</saml:NameID></saml:Subject></saml:Assertion>"#;
    let wrapped = signed.replace("</samlp:Response>", &format!("{evil}</samlp:Response>"));
    assert!(
        parse_signed_response(
            &b64_encode(wrapped.as_bytes()),
            &key,
            "_request-1",
            &cfg,
            ACS_URL
        )
        .is_err()
    );

    // Reusing the signed assertion's ID is rejected as ambiguous.
    let duplicate = signed.replace(
        "</samlp:Response>",
        r#"<saml:Assertion ID="_assertion-wrap" Version="2.0">x</saml:Assertion></samlp:Response>"#,
    );
    assert!(
        parse_signed_response(
            &b64_encode(duplicate.as_bytes()),
            &key,
            "_request-1",
            &cfg,
            ACS_URL
        )
        .is_err()
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn saml_endpoints_answer_503_without_configuration(db: PgPool) {
    let _lock = env_lock().await;
    clear_saml_env();
    let _guard = EnvGuard;
    let app = app(db);
    for reply in [
        send(app.clone(), get("/api/v1/auth/saml/metadata")).await,
        send(app.clone(), get("/api/v1/auth/saml/login?tenant_slug=acme")).await,
        send(
            app.clone(),
            post_form(
                "/api/v1/auth/saml/acs",
                &[("SAMLResponse", "abc"), ("RelayState", "x")],
            ),
        )
        .await,
    ] {
        assert_eq!(
            reply.status,
            StatusCode::SERVICE_UNAVAILABLE,
            "{}",
            reply.text()
        );
        assert_eq!(reply.json()["error"]["code"], "SAML_NOT_CONFIGURED");
    }
}

#[sqlx::test(migrations = "../../migrations")]
async fn saml_metadata_advertises_the_acs(db: PgPool) {
    let _lock = env_lock().await;
    clear_saml_env();
    set_saml_env();
    let _guard = EnvGuard;
    let app = app(db);
    let reply = send(app, get("/api/v1/auth/saml/metadata")).await;
    assert_eq!(reply.status, StatusCode::OK);
    assert_eq!(
        reply.headers.get("content-type").unwrap(),
        "application/samlmetadata+xml"
    );
    let body = reply.text();
    assert!(
        body.contains(&format!(r#"entityID="{ENTITY_ID}""#)),
        "{body}"
    );
    assert!(body.contains(&format!(r#"Location="{ACS_URL}""#)), "{body}");
}

#[sqlx::test(migrations = "../../migrations")]
async fn saml_acs_issues_a_session_and_rejects_replays(db: PgPool) {
    let _lock = env_lock().await;
    clear_saml_env();
    set_saml_env();
    let _guard = EnvGuard;

    let tenant = seed_tenant(&db, "acme").await;
    let user = seed_user(&db, tenant, "alice@acme.test", &["employee"]).await;
    let app = app(db.clone());

    let (relay_state, request_id) = start_login(&app).await;
    let stored: String =
        sqlx::query_scalar("SELECT nonce FROM auth.sso_states WHERE tenant_slug = 'acme'")
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(stored, request_id);

    let response = build_response(&ResponseOptions::valid(
        "_assertion-1",
        "alice@acme.test",
        &request_id,
    ));
    let reply = post_acs(&app, &response, &relay_state).await;
    assert_eq!(reply.status, StatusCode::SEE_OTHER, "{}", reply.text());
    let location = reply.location();
    assert!(location.starts_with(FRONTEND_CALLBACK), "{location}");
    assert_eq!(query_param(&location, "return_to"), "/dashboard");
    let code = query_param(&location, "code");

    let reply = send(
        app.clone(),
        post_json(
            "/api/v1/auth/sso/exchange",
            &serde_json::json!({ "code": code }),
        ),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.text());
    let body = reply.json();
    assert_eq!(body["data"]["email"], "alice@acme.test");
    let expected_user = user.to_string();
    assert_eq!(body["data"]["user_id"], expected_user);
    assert!(!body["data"]["access_token"].as_str().unwrap().is_empty());

    // The handshake row is single use: the same RelayState cannot sign in again.
    let reply = post_acs(&app, &response, &relay_state).await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{}", reply.text());
}

#[sqlx::test(migrations = "../../migrations")]
async fn saml_acs_reads_the_configured_email_attribute(db: PgPool) {
    let _lock = env_lock().await;
    clear_saml_env();
    set_saml_env();
    // SAFETY: holds ENV_LOCK.
    unsafe { std::env::set_var("SAML_EMAIL_ATTRIBUTE", "urn:myhrms:email") };
    let _guard = EnvGuard;

    let tenant = seed_tenant(&db, "acme").await;
    let user = seed_user(&db, tenant, "alice@acme.test", &["employee"]).await;
    let app = app(db.clone());

    let (relay_state, request_id) = start_login(&app).await;
    let mut options = ResponseOptions::valid("_assertion-attr", "opaque-subject-1", &request_id);
    options.attribute = Some(("urn:myhrms:email", "alice@acme.test"));
    let reply = post_acs(&app, &build_response(&options), &relay_state).await;
    assert_eq!(reply.status, StatusCode::SEE_OTHER, "{}", reply.text());

    let subject: Option<String> =
        sqlx::query_scalar("SELECT sso_subject FROM auth.users WHERE id = $1")
            .bind(user)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(subject.as_deref(), Some("opaque-subject-1"));
}

#[sqlx::test(migrations = "../../migrations")]
async fn saml_acs_rejects_a_tampered_signature(db: PgPool) {
    let _lock = env_lock().await;
    clear_saml_env();
    set_saml_env();
    let _guard = EnvGuard;
    let tenant = seed_tenant(&db, "acme").await;
    seed_user(&db, tenant, "alice@acme.test", &["employee"]).await;
    let app = app(db);
    let (relay_state, request_id) = start_login(&app).await;
    let mut options = ResponseOptions::valid("_assertion-2", "alice@acme.test", &request_id);
    options.tamper_after_signing = true;
    let reply = post_acs(&app, &build_response(&options), &relay_state).await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{}", reply.text());
}

#[sqlx::test(migrations = "../../migrations")]
async fn saml_acs_rejects_unsigned_assertions(db: PgPool) {
    let _lock = env_lock().await;
    clear_saml_env();
    set_saml_env();
    let _guard = EnvGuard;
    let tenant = seed_tenant(&db, "acme").await;
    seed_user(&db, tenant, "alice@acme.test", &["employee"]).await;
    let app = app(db);
    let (relay_state, request_id) = start_login(&app).await;
    let mut options = ResponseOptions::valid("_assertion-3", "alice@acme.test", &request_id);
    options.signed = false;
    let reply = post_acs(&app, &build_response(&options), &relay_state).await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{}", reply.text());
}

#[sqlx::test(migrations = "../../migrations")]
async fn saml_acs_rejects_a_signature_from_an_untrusted_key(db: PgPool) {
    let _lock = env_lock().await;
    clear_saml_env();
    set_saml_env();
    let _guard = EnvGuard;
    let tenant = seed_tenant(&db, "acme").await;
    seed_user(&db, tenant, "alice@acme.test", &["employee"]).await;
    let app = app(db);
    let (relay_state, request_id) = start_login(&app).await;
    let mut options = ResponseOptions::valid("_assertion-4", "alice@acme.test", &request_id);
    options.signing_key = OTHER_KEY;
    let reply = post_acs(&app, &build_response(&options), &relay_state).await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{}", reply.text());
}

#[sqlx::test(migrations = "../../migrations")]
async fn saml_acs_rejects_expired_assertions(db: PgPool) {
    let _lock = env_lock().await;
    clear_saml_env();
    set_saml_env();
    let _guard = EnvGuard;
    let tenant = seed_tenant(&db, "acme").await;
    seed_user(&db, tenant, "alice@acme.test", &["employee"]).await;
    let app = app(db);
    let (relay_state, request_id) = start_login(&app).await;
    let mut options = ResponseOptions::valid("_assertion-5", "alice@acme.test", &request_id);
    options.expired = true;
    let reply = post_acs(&app, &build_response(&options), &relay_state).await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{}", reply.text());
}

#[sqlx::test(migrations = "../../migrations")]
async fn saml_acs_rejects_a_response_for_another_request(db: PgPool) {
    let _lock = env_lock().await;
    clear_saml_env();
    set_saml_env();
    let _guard = EnvGuard;
    let tenant = seed_tenant(&db, "acme").await;
    seed_user(&db, tenant, "alice@acme.test", &["employee"]).await;
    let app = app(db);
    let (relay_state, _request_id) = start_login(&app).await;
    let options = ResponseOptions::valid("_assertion-6", "alice@acme.test", "_other-request");
    let reply = post_acs(&app, &build_response(&options), &relay_state).await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{}", reply.text());
}

#[sqlx::test(migrations = "../../migrations")]
async fn saml_acs_requires_relay_state(db: PgPool) {
    let _lock = env_lock().await;
    clear_saml_env();
    set_saml_env();
    let _guard = EnvGuard;
    let app = app(db);
    let reply = send(
        app,
        post_form(
            "/api/v1/auth/saml/acs",
            &[("SAMLResponse", &b64_encode(b"<x/>"))],
        ),
    )
    .await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{}", reply.text());
}
