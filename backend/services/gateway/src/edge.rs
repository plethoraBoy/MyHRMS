//! Edge security layer for the gateway (architecture item 1).
//!
//! The gateway is the only public entry point. This middleware runs before the
//! reverse-proxy handler and adds, in order:
//!   1. local HS256 JWT verification (the same key/issuer the services use);
//!   2. `jti` revocation denylist (Redis, written by auth on logout);
//!   3. tenant status + effective module entitlement from the `organization`
//!      internal context endpoint (cached in Redis for 60s);
//!   4. per-tenant, per-route-module fixed-window rate limiting by plan tier;
//!   5. trusted identity headers (`x-tenant-id`, `x-user-id`, `x-roles`,
//!      `x-request-id`).
//!
//! Downstream services STILL verify the JWT themselves (`AuthUser`); the
//! headers are a convenience, never the trust boundary. Client-supplied
//! identity headers are always stripped first.
//!
//! The IdP endpoints (`/api/v1/auth/*`, `/api/v1/sessions/*`) are exempt from
//! gateway JWT verification: they are how a token is obtained/refreshed and
//! enforce their own (MFA/SAML/SCIM) auth. Health/metrics/OpenAPI are public.

use axum::Json;
use axum::extract::{Request, State};
use axum::http::header::AUTHORIZATION;
use axum::http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use hrms_security::{JwtConfig, verify};
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use uuid::Uuid;

use crate::AppState;

const CONTEXT_TTL_SECS: u64 = 60;
/// Secondary stale cache: served only when the primary cache is cold and the
/// organization endpoint is unavailable (item 8).
const CONTEXT_STALE_TTL_SECS: u64 = 600;
const CONTEXT_CACHE_PREFIX: &str = "hrms:ctx:";
const CONTEXT_STALE_PREFIX: &str = "hrms:ctx:stale:";
/// Short cache for the per-user token_version credential check (item 4).
const TOKEN_VERSION_TTL_SECS: u64 = 30;
const TOKEN_VERSION_PREFIX: &str = "hrms:tv:";

/// Tenant edge context returned by `organization`
/// `GET /internal/tenants/{id}/context`. Field names match that JSON exactly.
#[derive(Clone, Debug, serde::Serialize, Deserialize)]
pub struct TenantContext {
    pub tenant_id: Uuid,
    #[serde(default)]
    pub subdomain: String,
    /// `active` | `suspended` | `decommissioned`.
    pub status: String,
    #[serde(default)]
    pub lifecycle_state: String,
    #[serde(default)]
    pub plan: String,
    /// Effective entitled module codes (already evaluated by the shared engine).
    #[serde(default)]
    pub modules: Vec<String>,
    #[serde(default = "default_rate_limit")]
    pub rate_limit_per_minute: i64,
    #[serde(default)]
    pub region: Option<String>,
    #[serde(default)]
    pub platform: bool,
}

fn default_rate_limit() -> i64 {
    2_000
}

#[derive(Deserialize)]
struct Envelope<T> {
    data: T,
}

/// In-process state used by unit tests (and as the rate-limit fallback).
#[derive(Default)]
struct MemEdge {
    revoked: Mutex<HashSet<String>>,
    contexts: Mutex<HashMap<Uuid, TenantContext>>,
    /// Long-TTL fallback cache (item 8).
    stale_contexts: Mutex<HashMap<Uuid, TenantContext>>,
    /// user_id -> current auth.users.token_version (item 4).
    token_versions: Mutex<HashMap<Uuid, i32>>,
    /// key -> (minute bucket, count)
    rates: Mutex<HashMap<String, (i64, i64)>>,
}

#[derive(Clone)]
pub struct Edge {
    jwt: Arc<JwtConfig>,
    http: reqwest::Client,
    org_url: String,
    auth_url: String,
    internal_token: String,
    redis: Option<redis::Client>,
    mem: Arc<MemEdge>,
}

impl Edge {
    pub fn new(jwt: JwtConfig, http: reqwest::Client, redis: Option<redis::Client>) -> Self {
        Self {
            jwt: Arc::new(jwt),
            http,
            org_url: std::env::var("ORG_URL")
                .unwrap_or_else(|_| "http://organization:8082".to_string()),
            auth_url: std::env::var("AUTH_URL").unwrap_or_else(|_| "http://auth:8081".to_string()),
            internal_token: std::env::var("INTERNAL_SERVICE_TOKEN").unwrap_or_default(),
            redis,
            mem: Arc::new(MemEdge::default()),
        }
    }

    /// Test constructor: no Redis/HTTP; contexts and revocation are in-memory.
    #[cfg(test)]
    fn for_tests(jwt: JwtConfig, contexts: HashMap<Uuid, TenantContext>) -> Self {
        let mem = Arc::new(MemEdge::default());
        mem.contexts.lock().unwrap().extend(contexts);
        Self {
            jwt: Arc::new(jwt),
            http: reqwest::Client::new(),
            org_url: String::new(),
            auth_url: String::new(),
            internal_token: String::new(),
            redis: None,
            mem,
        }
    }

    pub fn verify_token(&self, token: &str) -> Result<hrms_security::Claims, ()> {
        hrms_security::verify(self.jwt.as_ref(), token).map_err(|_| ())
    }

    async fn is_revoked(&self, jti: &str) -> Result<bool, ()> {
        if jti.is_empty() {
            return Ok(false);
        }
        if self.mem.revoked.lock().unwrap().contains(jti) {
            return Ok(true);
        }
        let Some(client) = self.redis.as_ref() else {
            // No revocation backend configured (dev/local mode). Revocation on
            // logout is not enforceable without Redis; tokens remain bounded by TTL.
            return Ok(false);
        };
        // Fail closed when a configured revocation backend is unreachable.
        // Silently allowing requests during a Redis outage would make logout/
        // revocation unenforceable for the full access-token TTL.
        let mut conn = client
            .get_multiplexed_async_connection()
            .await
            .map_err(|e| {
                tracing::warn!(error = %e, "revocation check unavailable: redis connection failed");
            })?;
        let key = hrms_security::revocation_key(jti);
        match redis::cmd("EXISTS")
            .arg(key)
            .query_async::<i64>(&mut conn)
            .await
        {
            Ok(n) => Ok(n > 0),
            Err(e) => {
                tracing::warn!(error = %e, "revocation check unavailable: redis query failed");
                Err(())
            }
        }
    }

    async fn tenant_context(&self, tenant_id: Uuid) -> Result<TenantContext, ContextError> {
        if let Some(ctx) = self.mem.contexts.lock().unwrap().get(&tenant_id).cloned() {
            return Ok(ctx);
        }

        let cache_key = format!("{CONTEXT_CACHE_PREFIX}{tenant_id}");
        if let Some(client) = self.redis.as_ref()
            && let Ok(mut conn) = client.get_multiplexed_async_connection().await
            && let Ok(Some(raw)) = redis::cmd("GET")
                .arg(&cache_key)
                .query_async::<Option<String>>(&mut conn)
                .await
            && let Ok(ctx) = serde_json::from_str::<TenantContext>(&raw)
        {
            return Ok(ctx);
        }

        let url = format!(
            "{}/internal/tenants/{}/context",
            self.org_url.trim_end_matches('/'),
            tenant_id
        );
        let response = self
            .http
            .get(url)
            .header("x-internal-token", &self.internal_token)
            .timeout(Duration::from_secs(3))
            .send()
            .await;

        let response = match response {
            Ok(response) => response,
            // Organization unreachable: fail closed. Stale tenant status/modules
            // must not authorize requests when the source of truth is unavailable.
            Err(_) => return self.stale_context(tenant_id).await,
        };

        // An authoritative 404 means the tenant really is unknown: never serve
        // stale data for it (fail-closed for unknown tenants).
        if response.status() == StatusCode::NOT_FOUND {
            return Err(ContextError::NotFound);
        }
        if !response.status().is_success() {
            return self.stale_context(tenant_id).await;
        }
        let envelope: Envelope<TenantContext> = match response.json().await {
            Ok(envelope) => envelope,
            Err(_) => return self.stale_context(tenant_id).await,
        };
        let context = envelope.data;

        if let Some(client) = self.redis.as_ref()
            && let Ok(mut conn) = client.get_multiplexed_async_connection().await
            && let Ok(raw) = serde_json::to_string(&context)
        {
            // Fresh primary cache.
            let _: () = redis::cmd("SETEX")
                .arg(&cache_key)
                .arg(CONTEXT_TTL_SECS)
                .arg(&raw)
                .query_async(&mut conn)
                .await
                .unwrap_or(());
            // Long-TTL fallback used only when the primary is cold and org is down.
            let stale_key = format!("{CONTEXT_STALE_PREFIX}{tenant_id}");
            let _: () = redis::cmd("SETEX")
                .arg(&stale_key)
                .arg(CONTEXT_STALE_TTL_SECS)
                .arg(raw)
                .query_async(&mut conn)
                .await
                .unwrap_or(());
        }
        // Mirror the stale copy in memory for the unit-test source too.
        self.mem
            .stale_contexts
            .lock()
            .unwrap()
            .insert(tenant_id, context.clone());
        Ok(context)
    }

    /// Fail closed when the live tenant-context source is unavailable.
    ///
    /// Security: stale tenant context must NOT be used for authorization.
    /// Serving a stale "active" status or stale module set could allow a
    /// suspended tenant or revoked entitlement to continue after the source of
    /// truth became unavailable. Callers receive Unavailable and the gateway
    /// returns 503.
    async fn stale_context(&self, tenant_id: Uuid) -> Result<TenantContext, ContextError> {
        tracing::warn!(
            tenant_id = %tenant_id,
            "tenant context unavailable; refusing stale authorization context"
        );
        Err(ContextError::Unavailable)
    }

    /// Current `auth.users.token_version` for the user.
    ///
    /// Security: this check is fail-closed. If the version source cannot be
    /// confirmed (auth unavailable / parse error), we return Unavailable so the
    /// caller rejects the request rather than silently accepting a potentially
    /// stale/revoked credential. An explicit in-memory value is used by tests.
    async fn token_version(
        &self,
        user_id: Uuid,
        tenant_id: Uuid,
    ) -> Result<i32, VersionCheckError> {
        if let Some(version) = self
            .mem
            .token_versions
            .lock()
            .unwrap()
            .get(&user_id)
            .copied()
        {
            return Ok(version);
        }
        let cache_key = format!("{TOKEN_VERSION_PREFIX}{user_id}");
        if let Some(client) = self.redis.as_ref()
            && let Ok(mut conn) = client.get_multiplexed_async_connection().await
            && let Ok(Some(raw)) = redis::cmd("GET")
                .arg(&cache_key)
                .query_async::<Option<String>>(&mut conn)
                .await
            && let Ok(version) = raw.parse::<i32>()
        {
            return Ok(version);
        }
        if self.auth_url.trim().is_empty() {
            // No token-version source configured (local/test harness). When an
            // auth source IS configured, unavailability is fail-closed below.
            return Ok(0);
        }
        let url = format!(
            "{}/internal/users/{user_id}/token-version?tenant_id={tenant_id}",
            self.auth_url.trim_end_matches('/')
        );
        let response = self
            .http
            .get(url)
            .header("x-internal-token", &self.internal_token)
            .timeout(Duration::from_secs(2))
            .send()
            .await
            .map_err(|e| {
                tracing::warn!(error = %e, user_id = %user_id, "token-version check unavailable: auth request failed");
                VersionCheckError::Unavailable
            })?;
        if response.status() == StatusCode::NOT_FOUND {
            return Err(VersionCheckError::NotFound);
        }
        if !response.status().is_success() {
            tracing::warn!(status = %response.status(), user_id = %user_id, "token-version check unavailable: auth returned non-success");
            return Err(VersionCheckError::Unavailable);
        }
        let envelope: Envelope<serde_json::Value> = response.json().await.map_err(|e| {
            tracing::warn!(error = %e, user_id = %user_id, "token-version check unavailable: invalid auth response");
            VersionCheckError::Unavailable
        })?;
        let version = envelope
            .data
            .get("token_version")
            .and_then(|value| value.as_i64())
            .ok_or_else(|| {
                tracing::warn!(user_id = %user_id, "token-version check unavailable: missing token_version field");
                VersionCheckError::Unavailable
            })? as i32;
        if let Some(client) = self.redis.as_ref()
            && let Ok(mut conn) = client.get_multiplexed_async_connection().await
        {
            let _: () = redis::cmd("SETEX")
                .arg(&cache_key)
                .arg(TOKEN_VERSION_TTL_SECS)
                .arg(version)
                .query_async(&mut conn)
                .await
                .unwrap_or(());
        }
        Ok(version)
    }

    /// Fixed-window per-tenant counter. Redis is the shared counter; the
    /// in-process map keeps limiting working during a Redis outage and backs
    /// the unit tests.
    async fn rate_allowed(&self, tenant_id: Uuid, bucket: &str, limit: i64) -> bool {
        let limit = limit.max(1);
        let minute = current_minute();
        let key = format!("hrms:rl:t:{tenant_id}:{bucket}:{minute}");

        if let Some(client) = self.redis.as_ref()
            && let Ok(mut conn) = client.get_multiplexed_async_connection().await
            && let Ok(count) = redis::cmd("INCR")
                .arg(&key)
                .query_async::<i64>(&mut conn)
                .await
        {
            if count == 1 {
                let _: () = redis::cmd("EXPIRE")
                    .arg(&key)
                    .arg(60)
                    .query_async(&mut conn)
                    .await
                    .unwrap_or(());
            }
            return count <= limit;
        }

        let mut rates = self.mem.rates.lock().unwrap();
        let entry = rates.entry(key).or_insert((minute, 0));
        if entry.0 != minute {
            *entry = (minute, 0);
        }
        entry.1 += 1;
        entry.1 <= limit
    }
}

enum ContextError {
    NotFound,
    Unavailable,
}

#[derive(Debug, Clone, Copy)]
enum VersionCheckError {
    Unavailable,
    NotFound,
}

fn current_minute() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() / 60)
        .unwrap_or(0) as i64
}

fn under(path: &str, base: &str) -> bool {
    path == base || path.starts_with(&format!("{base}/"))
}

/// Paths that never require a gateway-verified user JWT.
pub(crate) fn is_public_path(path: &str) -> bool {
    matches!(
        path,
        "/healthz"
            | "/readyz"
            | "/metrics"
            | "/openapi.json"
            | "/api/openapi.json"
            | "/health/live"
            | "/health/ready"
    ) || under(path, "/api/v1/auth")
        || under(path, "/api/v1/sessions")
        || under(path, "/platform/api/v1/auth")
        || under(path, "/scim")
}

/// Platform control-plane paths are not tenant-module gated.
fn is_platform_path(path: &str) -> bool {
    under(path, "/api/v1/platform") || path.starts_with("/platform/api/v1/")
}

fn reject(status: StatusCode, code: &'static str, message: &str) -> Response {
    let body = serde_json::json!({ "error": { "code": code, "message": message } });
    (status, Json(body)).into_response()
}

fn insert_header(headers: &mut HeaderMap, name: HeaderName, value: &str) {
    if let Ok(value) = HeaderValue::from_str(value) {
        headers.insert(name, value);
    }
}

/// The edge middleware. See module docs for the ordered checks.
pub async fn gate(State(state): State<AppState>, request: Request, next: Next) -> Response {
    let edge = state.edge.clone();
    let (mut parts, body) = request.into_parts();
    let path = parts.uri.path().to_string();

    // Never trust inbound identity headers; the gateway is the only setter.
    for name in [
        HeaderName::from_static("x-tenant-id"),
        HeaderName::from_static("x-user-id"),
        HeaderName::from_static("x-roles"),
    ] {
        parts.headers.remove(name);
    }

    if parts.method == Method::OPTIONS || is_public_path(&path) {
        return next.run(Request::from_parts(parts, body)).await;
    }

    let token = parts
        .headers
        .get(AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "));
    let Some(token) = token else {
        return reject(
            StatusCode::UNAUTHORIZED,
            "AUTH_REQUIRED",
            "authentication required",
        );
    };

    let claims = match verify(edge.jwt.as_ref(), token) {
        Ok(claims) => claims,
        Err(_) => {
            return reject(
                StatusCode::UNAUTHORIZED,
                "INVALID_TOKEN",
                "invalid or expired token",
            );
        }
    };

    match edge.is_revoked(&claims.jti).await {
        Ok(true) => {
            return reject(
                StatusCode::UNAUTHORIZED,
                "TOKEN_REVOKED",
                "token has been revoked",
            );
        }
        Ok(false) => {}
        Err(()) => {
            return reject(
                StatusCode::SERVICE_UNAVAILABLE,
                "AUTHZ_SOURCE_UNAVAILABLE",
                "authorization source temporarily unavailable",
            );
        }
    }

    // Reject JWTs minted before a credential/version bump (password change,
    // admin revoke, suspension). Fail closed: if the version source is
    // unavailable we reject rather than silently accepting a stale credential.
    match edge.token_version(claims.sub, claims.tid).await {
        Ok(current_version) if claims.ver < current_version => {
            return reject(
                StatusCode::UNAUTHORIZED,
                "TOKEN_VERSION_STALE",
                "session credentials are no longer valid",
            );
        }
        Ok(_) => {}
        Err(VersionCheckError::NotFound) => {
            return reject(
                StatusCode::UNAUTHORIZED,
                "INVALID_TOKEN_SUBJECT",
                "token subject is no longer valid",
            );
        }
        Err(VersionCheckError::Unavailable) => {
            return reject(
                StatusCode::SERVICE_UNAVAILABLE,
                "AUTHZ_SOURCE_UNAVAILABLE",
                "authorization source temporarily unavailable",
            );
        }
    }

    let context = match edge.tenant_context(claims.tid).await {
        Ok(context) => context,
        Err(ContextError::NotFound) => {
            return reject(
                StatusCode::FORBIDDEN,
                "TENANT_UNKNOWN",
                "tenant is not registered",
            );
        }
        Err(ContextError::Unavailable) => {
            return reject(
                StatusCode::SERVICE_UNAVAILABLE,
                "TENANT_CONTEXT_UNAVAILABLE",
                "tenant context is temporarily unavailable",
            );
        }
    };

    if context.status == "suspended" {
        return reject(
            StatusCode::PAYMENT_REQUIRED,
            "TENANT_SUSPENDED",
            "tenant subscription is suspended",
        );
    }
    if context.status == "decommissioned" {
        return reject(
            StatusCode::FORBIDDEN,
            "TENANT_DECOMMISSIONED",
            "tenant has been decommissioned",
        );
    }

    let platform_path = is_platform_path(&path);
    if !context.platform
        && !platform_path
        && let Some(module) = hrms_database::module_for_path(&path)
        && !context.modules.iter().any(|code| code.as_str() == module)
    {
        tracing::warn!(tenant_id = %claims.tid, %module, %path, "gateway: module not entitled");
        return reject(
            StatusCode::FORBIDDEN,
            "MODULE_NOT_ENTITLED",
            "your plan does not include this module",
        );
    }

    let bucket = hrms_database::module_for_path(&path).unwrap_or(if platform_path {
        "platform"
    } else {
        "core"
    });
    let tenant_rate_limit = std::env::var("GATEWAY_TENANT_RATE_LIMIT_PER_MINUTE")
        .ok()
        .and_then(|v| v.parse::<i64>().ok())
        .filter(|v| *v > 0)
        .unwrap_or(context.rate_limit_per_minute);
    if !edge
        .rate_allowed(claims.tid, bucket, tenant_rate_limit)
        .await
    {
        return reject(
            StatusCode::TOO_MANY_REQUESTS,
            "RATE_LIMITED",
            "tenant request rate limit exceeded",
        );
    }

    insert_header(
        &mut parts.headers,
        HeaderName::from_static("x-tenant-id"),
        &claims.tid.to_string(),
    );
    insert_header(
        &mut parts.headers,
        HeaderName::from_static("x-user-id"),
        &claims.sub.to_string(),
    );
    insert_header(
        &mut parts.headers,
        HeaderName::from_static("x-roles"),
        &claims.roles.join(","),
    );
    if parts.headers.get("x-request-id").is_none() {
        insert_header(
            &mut parts.headers,
            HeaderName::from_static("x-request-id"),
            &Uuid::new_v4().to_string(),
        );
    }

    next.run(Request::from_parts(parts, body)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::routing::get;
    use hrms_security::issue;
    use serde_json::{Value, json};
    use tower::ServiceExt;

    fn test_jwt() -> JwtConfig {
        JwtConfig {
            secret: "unit-test-secret-at-least-32-bytes-long".to_string(),
            issuer: "hrms-test".to_string(),
        }
    }

    fn context(
        tenant_id: Uuid,
        status: &str,
        modules: &[&str],
        rate_limit_per_minute: i64,
    ) -> TenantContext {
        TenantContext {
            tenant_id,
            subdomain: "acme".to_string(),
            status: status.to_string(),
            lifecycle_state: if status == "active" {
                "active".to_string()
            } else {
                status.to_string()
            },
            plan: "standard".to_string(),
            modules: modules.iter().map(|m| (*m).to_string()).collect(),
            rate_limit_per_minute,
            region: Some("local".to_string()),
            platform: false,
        }
    }

    async fn echo_headers(headers: HeaderMap) -> Json<Value> {
        Json(json!({
            "x-tenant-id": headers.get("x-tenant-id").and_then(|v| v.to_str().ok()),
            "x-user-id": headers.get("x-user-id").and_then(|v| v.to_str().ok()),
            "x-roles": headers.get("x-roles").and_then(|v| v.to_str().ok()),
            "x-request-id": headers.get("x-request-id").and_then(|v| v.to_str().ok()),
            "x-support-tenant-id": headers.get("x-support-tenant-id").and_then(|v| v.to_str().ok()),
            "x-support-grant-id": headers.get("x-support-grant-id").and_then(|v| v.to_str().ok()),
        }))
    }

    /// Builds a minimal AppState + router with ONLY the edge layer in front of
    /// an echo handler, so the tests exercise the real middleware.
    async fn harness(ctx: TenantContext) -> (axum::Router, Edge, Uuid, JwtConfig) {
        let jwt = test_jwt();
        let tenant_id = ctx.tenant_id;
        let edge = Edge::for_tests(jwt.clone(), HashMap::from([(tenant_id, ctx)]));
        let state = AppState {
            http: reqwest::Client::new(),
            redis: redis::Client::open("redis://127.0.0.1:6379").expect("redis client"),
            routes: Arc::new(Vec::new()),
            fallback: Arc::new(Mutex::new(HashMap::new())),
            trusted_proxies: Arc::new(Vec::new()),
            edge: edge.clone(),
        };
        let app = axum::Router::new()
            .route("/api/v1/employees", get(echo_headers))
            .route("/api/v1/payroll/runs", get(echo_headers))
            .layer(axum::middleware::from_fn_with_state(state, gate));
        (app, edge, tenant_id, jwt)
    }

    fn token(jwt: &JwtConfig, tenant_id: Uuid) -> String {
        token_ver(jwt, tenant_id, 0)
    }

    fn token_ver(jwt: &JwtConfig, tenant_id: Uuid, ver: i32) -> String {
        issue(
            jwt,
            Uuid::new_v4(),
            tenant_id,
            vec!["tenant_admin".to_string()],
            vec!["*".to_string()],
            ver,
            900,
        )
        .expect("token")
    }

    fn get_request(uri: &str, token: Option<&str>) -> Request {
        let mut builder = axum::http::Request::builder().method(Method::GET).uri(uri);
        if let Some(token) = token {
            builder = builder.header(AUTHORIZATION, format!("Bearer {token}"));
        }
        builder.body(axum::body::Body::empty()).expect("request")
    }

    #[tokio::test]
    async fn missing_and_invalid_tokens_are_401() {
        let (app, _, _, _) = harness(context(Uuid::new_v4(), "active", &["employees"], 1000)).await;

        let response = app
            .clone()
            .oneshot(get_request("/api/v1/employees", None))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);

        let response = app
            .oneshot(get_request("/api/v1/employees", Some("not-a-jwt")))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn revoked_jti_is_401() {
        let tenant_id = Uuid::new_v4();
        let (app, edge, _, jwt) = harness(context(tenant_id, "active", &["employees"], 1000)).await;
        let token = token(&jwt, tenant_id);
        let claims = verify(&jwt, &token).expect("valid token");
        edge.mem.revoked.lock().unwrap().insert(claims.jti.clone());

        let response = app
            .oneshot(get_request("/api/v1/employees", Some(&token)))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let json: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["error"]["code"], "TOKEN_REVOKED");
    }

    #[tokio::test]
    async fn suspended_tenant_is_402() {
        let tenant_id = Uuid::new_v4();
        let (app, _, _, jwt) = harness(context(tenant_id, "suspended", &[], 1000)).await;
        let token = token(&jwt, tenant_id);

        let response = app
            .oneshot(get_request("/api/v1/employees", Some(&token)))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::PAYMENT_REQUIRED);
    }

    #[tokio::test]
    async fn unentitled_module_is_403() {
        let tenant_id = Uuid::new_v4();
        // Tenant bought payroll but not employees.
        let (app, _, _, jwt) = harness(context(tenant_id, "active", &["payroll"], 1000)).await;
        let token = token(&jwt, tenant_id);

        let response = app
            .oneshot(get_request("/api/v1/employees", Some(&token)))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let json: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["error"]["code"], "MODULE_NOT_ENTITLED");
    }

    #[tokio::test]
    async fn requests_over_plan_limit_are_429() {
        let tenant_id = Uuid::new_v4();
        let (app, _, _, jwt) = harness(context(tenant_id, "active", &["employees"], 2)).await;
        let token = token(&jwt, tenant_id);

        let mut statuses = Vec::new();
        for _ in 0..3 {
            let response = app
                .clone()
                .oneshot(get_request("/api/v1/employees", Some(&token)))
                .await
                .unwrap();
            statuses.push(response.status());
        }
        assert_eq!(statuses[0], StatusCode::OK);
        assert_eq!(statuses[1], StatusCode::OK);
        assert_eq!(statuses[2], StatusCode::TOO_MANY_REQUESTS);
    }

    #[tokio::test]
    async fn success_forwards_identity_headers() {
        let tenant_id = Uuid::new_v4();
        let (app, _edge, _tenant, jwt) =
            harness(context(tenant_id, "active", &["employees"], 1000)).await;
        let token = token(&jwt, tenant_id);
        let claims = verify(&jwt, &token).unwrap();
        // The access token's subject is a distinct user id within the tenant.
        assert_ne!(claims.sub, tenant_id);

        let response = app
            .oneshot(get_request("/api/v1/employees", Some(&token)))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let json: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["x-tenant-id"], tenant_id.to_string());
        assert_eq!(json["x-user-id"], claims.sub.to_string());
        assert_eq!(json["x-roles"], "tenant_admin");
        assert!(
            json["x-request-id"].as_str().is_some_and(|s| !s.is_empty()),
            "x-request-id must be set"
        );
    }

    #[tokio::test]
    async fn support_grant_headers_are_propagated_untouched() {
        let tenant_id = Uuid::new_v4();
        let (app, _edge, _tenant, jwt) =
            harness(context(tenant_id, "active", &["employees"], 1000)).await;
        let token = token(&jwt, tenant_id);

        let request = axum::http::Request::builder()
            .method(Method::GET)
            .uri("/api/v1/employees")
            .header(AUTHORIZATION, format!("Bearer {token}"))
            .header(
                "x-support-tenant-id",
                "11111111-1111-1111-1111-111111111111",
            )
            .header("x-support-grant-id", "22222222-2222-2222-2222-222222222222")
            .body(axum::body::Body::empty())
            .unwrap();

        let response = app.oneshot(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let json: Value = serde_json::from_slice(&body).unwrap();
        // Support-grant headers survive untouched so downstream can validate
        // the audited cross-tenant grant (item 8).
        assert_eq!(
            json["x-support-tenant-id"],
            "11111111-1111-1111-1111-111111111111"
        );
        assert_eq!(
            json["x-support-grant-id"],
            "22222222-2222-2222-2222-222222222222"
        );
        // The gateway-derived tenant header still comes from the verified JWT.
        assert_eq!(json["x-tenant-id"], tenant_id.to_string());
    }

    #[tokio::test]
    async fn stale_token_version_is_401() {
        let tenant_id = Uuid::new_v4();
        let (app, edge, _, jwt) = harness(context(tenant_id, "active", &["employees"], 1000)).await;
        // Token minted at credential version 1; auth.users is now at version 2.
        let token = token_ver(&jwt, tenant_id, 1);
        let claims = verify(&jwt, &token).unwrap();
        edge.mem
            .token_versions
            .lock()
            .unwrap()
            .insert(claims.sub, 2);

        let response = app
            .oneshot(get_request("/api/v1/employees", Some(&token)))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let json: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["error"]["code"], "TOKEN_VERSION_STALE");
    }

    #[tokio::test]
    async fn current_token_version_passes() {
        let tenant_id = Uuid::new_v4();
        let (app, edge, _, jwt) = harness(context(tenant_id, "active", &["employees"], 1000)).await;
        let token = token_ver(&jwt, tenant_id, 2);
        let claims = verify(&jwt, &token).unwrap();
        edge.mem
            .token_versions
            .lock()
            .unwrap()
            .insert(claims.sub, 2);

        let response = app
            .oneshot(get_request("/api/v1/employees", Some(&token)))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn token_version_source_unavailable_fails_closed() {
        let tenant_id = Uuid::new_v4();
        let (_app, mut edge, _, jwt) =
            harness(context(tenant_id, "active", &["employees"], 1000)).await;
        // Configured-but-unreachable auth source must fail closed.
        edge.auth_url = "http://127.0.0.1:1".to_string();
        let token = token_ver(&jwt, tenant_id, 1);
        let claims = verify(&jwt, &token).unwrap();
        let result = edge.token_version(claims.sub, claims.tid).await;
        assert!(matches!(result, Err(VersionCheckError::Unavailable)));
    }

    #[tokio::test]
    async fn stale_context_is_not_used_for_authorization() {
        let tenant_id = Uuid::new_v4();
        let (app, edge, _, jwt) = harness(context(tenant_id, "active", &["employees"], 1000)).await;
        // Primary cache cold; a stale copy exists; organization source is
        // unreachable. Security: do NOT serve stale tenant status/modules.
        edge.mem.contexts.lock().unwrap().remove(&tenant_id);
        edge.mem.stale_contexts.lock().unwrap().insert(
            tenant_id,
            context(tenant_id, "active", &["employees"], 1000),
        );
        let token = token(&jwt, tenant_id);

        let response = app
            .oneshot(get_request("/api/v1/employees", Some(&token)))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let json: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["error"]["code"], "TENANT_CONTEXT_UNAVAILABLE");
    }

    #[tokio::test]
    async fn no_context_and_org_down_returns_503() {
        let known_tenant = Uuid::new_v4();
        let (app, _edge, _, jwt) =
            harness(context(known_tenant, "active", &["employees"], 1000)).await;
        // A different tenant with no cached context at all.
        let unknown_tenant = Uuid::new_v4();
        let token = token(&jwt, unknown_tenant);

        let response = app
            .oneshot(get_request("/api/v1/employees", Some(&token)))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    }

    #[test]
    fn public_and_platform_path_classification() {
        assert!(is_public_path("/healthz"));
        assert!(is_public_path("/api/v1/auth/login"));
        assert!(is_public_path("/api/v1/auth/saml/acs"));
        assert!(is_public_path("/api/v1/sessions/abc"));
        assert!(!is_public_path("/api/v1/employees"));
        assert!(is_platform_path("/api/v1/platform/tenants"));
        assert!(is_platform_path("/platform/api/v1/tenants"));
        assert!(!is_platform_path("/api/v1/employees"));
    }
}
