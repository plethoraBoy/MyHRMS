use axum::Router;
use axum::body::{Body, to_bytes};
use axum::extract::{ConnectInfo, Request, State};
use axum::http::{HeaderMap, HeaderName, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::any;
use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;
use tower_http::cors::{Any, CorsLayer};
use uuid::Uuid;

mod edge;

/// Matches the per-service `DefaultBodyLimit` (2 MB) so the gateway never
/// rejects a request a downstream service would accept (e.g. document upload).
const MAX_BODY_BYTES: usize = 2 * 1024 * 1024;
const DEFAULT_RATE_LIMIT_PER_MINUTE: i64 = 120;
const UPSTREAM_CONNECT_TIMEOUT_SECS: u64 = 5;
const UPSTREAM_TIMEOUT_SECS: u64 = 60;

fn ip_rate_limit_per_minute() -> i64 {
    std::env::var("GATEWAY_IP_RATE_LIMIT_PER_MINUTE")
        .ok()
        .and_then(|v| v.parse::<i64>().ok())
        .filter(|v| *v > 0)
        .unwrap_or(DEFAULT_RATE_LIMIT_PER_MINUTE)
}

#[derive(Clone)]
struct AppState {
    http: reqwest::Client,
    redis: redis::Client,
    /// Edge authz / tenant-context / plan-rate-limit policy (item 1).
    edge: edge::Edge,
    routes: Arc<Vec<(&'static str, String)>>,
    /// Per-instance limiter used only while Redis is unreachable.
    fallback: Arc<std::sync::Mutex<std::collections::HashMap<String, (i64, i64)>>>,
    /// Direct peers whose `X-Forwarded-For` may be believed (reverse
    /// proxies / TLS terminators in front of the gateway). Empty by
    /// default: the peer IP itself is the client then, and any
    /// client-supplied forwarding header is ignored.
    trusted_proxies: Arc<Vec<IpAddr>>,
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .with_max_level(tracing::Level::INFO)
        .init();

    let http = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(
            UPSTREAM_CONNECT_TIMEOUT_SECS,
        ))
        .timeout(std::time::Duration::from_secs(UPSTREAM_TIMEOUT_SECS))
        .build()?;
    let redis = redis::Client::open(
        std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://localhost:6379".into()),
    )?;
    let jwt = hrms_security::JwtConfig::from_env();
    let edge = edge::Edge::new(jwt, http.clone(), Some(redis.clone()));
    let state = AppState {
        edge,
        http,
        redis,
        routes: Arc::new(vec![
            ("auth", env_or("AUTH_URL", "http://auth:8081")),
            ("sessions", env_or("AUTH_URL", "http://auth:8081")),
            (
                "organizations",
                env_or("ORG_URL", "http://organization:8082"),
            ),
            (
                "organization",
                env_or("ORG_URL", "http://organization:8082"),
            ),
            // Platform control-plane endpoints are served by the organization service.
            ("platform", env_or("ORG_URL", "http://organization:8082")),
            // Consolidated deployables (8 total incl. gateway): each prefix
            // below routes to its owning merged service; public paths are
            // unchanged from the pre-consolidation services.
            (
                "employees",
                env_or("PEOPLE_URL", "http://people-workforce:8083"),
            ),
            (
                "leave",
                env_or("PEOPLE_URL", "http://people-workforce:8083"),
            ),
            (
                "attendance",
                env_or("PEOPLE_URL", "http://people-workforce:8083"),
            ),
            (
                "onboarding",
                env_or("PEOPLE_URL", "http://people-workforce:8083"),
            ),
            (
                "workforce",
                env_or("PEOPLE_URL", "http://people-workforce:8083"),
            ),
            (
                "notifications",
                env_or("COMMS_URL", "http://communications:8085"),
            ),
            ("connect", env_or("COMMS_URL", "http://communications:8085")),
            (
                "payroll",
                env_or("FINANCE_URL", "http://finance-payroll:8087"),
            ),
            (
                "expenses",
                env_or("FINANCE_URL", "http://finance-payroll:8087"),
            ),
            (
                "recruitment",
                env_or("TALENT_URL", "http://talent-hiring:8088"),
            ),
            (
                "performance",
                env_or("TALENT_URL", "http://talent-hiring:8088"),
            ),
            (
                "learning",
                env_or("TALENT_URL", "http://talent-hiring:8088"),
            ),
            (
                "servicedesk",
                env_or("WORK_URL", "http://work-management:8094"),
            ),
            (
                "projects",
                env_or("WORK_URL", "http://work-management:8094"),
            ),
            ("assets", env_or("WORK_URL", "http://work-management:8094")),
            (
                "documents",
                env_or("WORK_URL", "http://work-management:8094"),
            ),
            // Merged-deployable aggregate docs (extracted module specs).
            (
                "people-workforce",
                env_or("PEOPLE_URL", "http://people-workforce:8083"),
            ),
            (
                "talent-hiring",
                env_or("TALENT_URL", "http://talent-hiring:8088"),
            ),
            (
                "finance-payroll",
                env_or("FINANCE_URL", "http://finance-payroll:8087"),
            ),
            (
                "work-management",
                env_or("WORK_URL", "http://work-management:8094"),
            ),
            (
                "communications",
                env_or("COMMS_URL", "http://communications:8085"),
            ),
            ("ai", env_or("ORG_URL", "http://organization:8082")),
            ("forms", env_or("ORG_URL", "http://organization:8082")),
            // School Health deployables. "reports" goes to school-reporting,
            // which serves the school report endpoints directly and proxies
            // the legacy organization report-builder paths through.
            (
                "schools",
                env_or("SCHOOL_CORE_URL", "http://school-core:8095"),
            ),
            (
                "classes",
                env_or("SCHOOL_CORE_URL", "http://school-core:8095"),
            ),
            (
                "sections",
                env_or("SCHOOL_CORE_URL", "http://school-core:8095"),
            ),
            (
                "academic-years",
                env_or("SCHOOL_CORE_URL", "http://school-core:8095"),
            ),
            (
                "students",
                env_or("SCHOOL_STUDENT_URL", "http://school-student:8096"),
            ),
            (
                "health",
                env_or("SCHOOL_HEALTH_URL", "http://school-health:8097"),
            ),
            (
                "pharmacy",
                env_or("SCHOOL_PHARMACY_URL", "http://school-pharmacy:8098"),
            ),
            (
                "reports",
                env_or("SCHOOL_REPORTING_URL", "http://school-reporting:8099"),
            ),
            ("dashboards", env_or("ORG_URL", "http://organization:8082")),
            ("workflows", env_or("ORG_URL", "http://organization:8082")),
            (
                "workflow-instances",
                env_or("ORG_URL", "http://organization:8082"),
            ),
        ]),
        fallback: Arc::new(std::sync::Mutex::new(std::collections::HashMap::new())),
        trusted_proxies: Arc::new(parse_trusted_proxies(
            &std::env::var("TRUSTED_PROXY_IPS").unwrap_or_default(),
        )),
    };
    if !state.trusted_proxies.is_empty() {
        tracing::info!(
            count = state.trusted_proxies.len(),
            "gateway will honour X-Forwarded-For from configured trusted proxies"
        );
    }

    let origins = env_or("CORS_ORIGINS", "http://localhost:3000");
    let cors = CorsLayer::new()
        .allow_origin(
            origins
                .split(',')
                .filter_map(|s| s.trim().parse::<HeaderValue>().ok())
                .collect::<Vec<_>>(),
        )
        .allow_methods(Any)
        .allow_headers([
            HeaderName::from_static("authorization"),
            HeaderName::from_static("content-type"),
            HeaderName::from_static("idempotency-key"),
            HeaderName::from_static("x-request-id"),
            HeaderName::from_static("x-support-grant-id"),
            HeaderName::from_static("x-support-tenant-id"),
        ]);

    let app = Router::new()
        .route("/healthz", any(|| async { StatusCode::OK }))
        .route("/health/live", any(|| async { StatusCode::OK }))
        .route("/readyz", any(readyz))
        .route("/health/ready", any(readyz))
        .route("/metrics", axum::routing::get(gateway_metrics))
        .route("/openapi.json", axum::routing::get(openapi_aggregate))
        .route("/api/openapi.json", axum::routing::get(openapi_aggregate))
        .route(
            "/api/v1/approvals/inbox",
            axum::routing::get(approval_inbox),
        )
        .route("/", any(proxy))
        .route("/{*path}", any(proxy))
        // Edge JWT/revocation/tenant/entitlement/plan-rate gate. Added before
        // with_state; it carries its own AppState clone via from_fn_with_state.
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            edge::gate,
        ))
        .with_state(state)
        .layer(cors);

    let addr = std::env::var("BIND_ADDR")
        .or_else(|_| std::env::var("GATEWAY_ADDR"))
        .unwrap_or_else(|_| "0.0.0.0:8080".into());
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    tracing::info!(%addr, "gateway listening");
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(async {
        let _ = tokio::signal::ctrl_c().await;
    })
    .await?;
    Ok(())
}

/// Readiness verifies the gateway's real dependency (Redis rate limiting).
/// Liveness stays unconditional so a Redis outage does not restart-loop us.
async fn readyz(State(state): State<AppState>) -> StatusCode {
    match state.redis.get_multiplexed_async_connection().await {
        Ok(mut conn) => {
            let pong: Result<String, _> = redis::cmd("PING").query_async(&mut conn).await;
            match pong {
                Ok(_) => StatusCode::OK,
                Err(_) => StatusCode::SERVICE_UNAVAILABLE,
            }
        }
        Err(_) => StatusCode::SERVICE_UNAVAILABLE,
    }
}

fn env_or(key: &str, default: &str) -> String {
    std::env::var(key).unwrap_or_else(|_| default.to_owned())
}

/// Prometheus text metrics. The gateway is a proxy, so the only gateway-local
/// metric today is gateway liveness. Stale tenant-context fallback is disabled
/// (fail-closed) so the stale-context counter remains 0 for compatibility.
async fn gateway_metrics(State(_state): State<AppState>) -> String {
    "hrms_gateway_up 1\n# HELP hrms_gateway_stale_context_serves_total Requests served from the stale tenant-context fallback cache (disabled: fail-closed).\n# TYPE hrms_gateway_stale_context_serves_total counter\nhrms_gateway_stale_context_serves_total 0\n".to_string()
}

async fn proxy(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    request: Request,
) -> Response {
    let request_id = request
        .headers()
        .get("x-request-id")
        .and_then(|v| v.to_str().ok())
        .filter(|v| !v.is_empty() && v.len() <= 64)
        .map(str::to_owned)
        .unwrap_or_else(|| Uuid::new_v4().to_string());

    // The rate-limit identity and the X-Forwarded-For sent downstream both
    // come from `client_ip`: the real peer, unless the peer is a configured
    // trusted proxy, in which case the forwarding chain is walked to the
    // first untrusted hop. Client-supplied forwarding headers from any
    // other peer are never believed.
    let forwarded_for = request
        .headers()
        .get_all("x-forwarded-for")
        .iter()
        .filter_map(|value| value.to_str().ok())
        .collect::<Vec<_>>()
        .join(",");
    let client = client_ip(
        peer.ip(),
        (!forwarded_for.is_empty()).then_some(forwarded_for.as_str()),
        &state.trusted_proxies,
    );

    if let Err(response) = rate_limit(&state, client.to_string()).await {
        let mut response = response;
        response
            .headers_mut()
            .insert("x-request-id", header(&request_id));
        return response;
    }

    let (parts, body) = request.into_parts();
    let path = parts.uri.path();
    if path == "/internal"
        || path.starts_with("/internal/")
        || path.starts_with("/api/v1/internal/")
        || path == "/api/v1/internal"
    {
        return with_request_id(
            (StatusCode::NOT_FOUND, Body::from("unknown API route")).into_response(),
            &request_id,
        );
    }
    let resolved = resolve_route(&state.routes, path);
    let Some((base, forwarded_path)) = resolved else {
        return with_request_id(
            (StatusCode::NOT_FOUND, Body::from("unknown API route")).into_response(),
            &request_id,
        );
    };

    let bytes = match to_bytes(body, MAX_BODY_BYTES).await {
        Ok(bytes) => bytes,
        Err(_) => {
            return with_request_id(
                (StatusCode::PAYLOAD_TOO_LARGE, Body::empty()).into_response(),
                &request_id,
            );
        }
    };

    let forwarded = match parts.uri.query() {
        Some(query) => format!("{forwarded_path}?{query}"),
        None => forwarded_path,
    };
    let mut outgoing = state
        .http
        .request(parts.method.clone(), format!("{base}{forwarded}"))
        .header("x-request-id", &request_id);

    for (name, value) in parts.headers.iter() {
        if matches!(
            name.as_str(),
            // Forwarded-address headers are set below from the real peer; a
            // client-supplied value must never reach the services (IP allowlists
            // trust it). The internal service token is likewise stripped: it
            // is a service-to-service secret clients must never present.
            "host"
                | "content-length"
                | "connection"
                | "traceparent"
                | "x-forwarded-for"
                | "x-real-ip"
                | "x-internal-token"
        ) {
            continue;
        }
        outgoing = outgoing.header(name.clone(), value.clone());
    }
    outgoing = outgoing.header(
        "traceparent",
        traceparent_header(parts.headers.get("traceparent")),
    );
    if let Ok(value) = client.to_string().parse::<HeaderValue>() {
        outgoing = outgoing.header("x-forwarded-for", value);
    }

    let response = match outgoing
        .timeout(std::time::Duration::from_secs(UPSTREAM_TIMEOUT_SECS))
        .body(bytes.to_vec())
        .send()
        .await
    {
        Ok(response) => response,
        Err(e) => {
            let status = if e.is_timeout() {
                StatusCode::GATEWAY_TIMEOUT
            } else {
                StatusCode::BAD_GATEWAY
            };
            tracing::error!(error = %e, %request_id, status = %status, "upstream request failed");
            return with_request_id(
                (status, Body::from("upstream unavailable")).into_response(),
                &request_id,
            );
        }
    };

    let status =
        StatusCode::from_u16(response.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let mut builder = Response::builder().status(status);
    if let Some(headers) = builder.headers_mut() {
        for (name, value) in response.headers() {
            if matches!(name.as_str(), "content-length" | "transfer-encoding") {
                continue;
            }
            headers.insert(name.clone(), value.clone());
        }
        headers.insert("x-request-id", header(&request_id));
    }
    match response.bytes().await {
        Ok(bytes) => builder
            .body(Body::from(bytes))
            .unwrap_or_else(|_| (StatusCode::BAD_GATEWAY, Body::empty()).into_response()),
        Err(_) => (StatusCode::BAD_GATEWAY, Body::empty()).into_response(),
    }
}

/// Parses `TRUSTED_PROXY_IPS`: a comma-separated list of exact proxy IPs
/// whose `X-Forwarded-For` header may be believed. Invalid entries are
/// skipped with a warning; an empty value trusts nobody (the default).
fn parse_trusted_proxies(raw: &str) -> Vec<IpAddr> {
    raw.split(',')
        .filter_map(|entry| {
            let entry = entry.trim();
            if entry.is_empty() {
                return None;
            }
            match entry.parse::<IpAddr>() {
                Ok(ip) => Some(ip),
                Err(_) => {
                    tracing::warn!(entry, "ignoring invalid TRUSTED_PROXY_IPS entry");
                    None
                }
            }
        })
        .collect()
}

/// The client IP for rate limiting and downstream `X-Forwarded-For`.
/// Unless the direct peer is a configured trusted proxy, the peer itself
/// is the client and forwarding headers are ignored (they are spoofable).
/// Behind a trusted proxy, the chain is walked right-to-left past trusted
/// hops — a client can prepend fake entries, but cannot forge the entry
/// its own connection reached. If every hop is trusted, the leftmost
/// (original) entry is the best available claim.
fn client_ip(peer: IpAddr, forwarded_for: Option<&str>, trusted: &[IpAddr]) -> IpAddr {
    if !trusted.contains(&peer) {
        return peer;
    }
    let Some(chain) = forwarded_for else {
        return peer;
    };
    let hops: Vec<IpAddr> = chain
        .split(',')
        .filter_map(|hop| hop.trim().parse::<IpAddr>().ok())
        .collect();
    for hop in hops.iter().rev() {
        if !trusted.contains(hop) {
            return *hop;
        }
    }
    hops.first().copied().unwrap_or(peer)
}

async fn rate_limit(state: &AppState, ip: String) -> Result<(), Response> {
    let mut conn = match state.redis.get_multiplexed_async_connection().await {
        Ok(conn) => conn,
        // Redis is down: keep enforcing a limit per gateway instance.
        Err(_) => return local_rate_limit(state, &ip),
    };
    let minute = chrono_like_minute();
    let key = format!("rl:{}:{}", ip, minute);
    let count: i64 = match redis::cmd("INCR").arg(&key).query_async(&mut conn).await {
        Ok(count) => count,
        Err(_) => return local_rate_limit(state, &ip),
    };
    if count == 1 {
        let _: () = redis::cmd("EXPIRE")
            .arg(&key)
            .arg(60)
            .query_async(&mut conn)
            .await
            .unwrap_or(());
    }
    if count > ip_rate_limit_per_minute() {
        return Err(rate_limited_response());
    }
    Ok(())
}

/// Same budget as the Redis limiter, scoped to this process. Used only as a
/// fallback so an outage cannot disable rate limiting entirely.
fn local_rate_limit(state: &AppState, ip: &str) -> Result<(), Response> {
    let minute = chrono_like_minute();
    let mut guard = state
        .fallback
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if guard.len() > 10_000 {
        guard.clear();
    }
    let entry = guard.entry(ip.to_string()).or_insert((minute, 0));
    if entry.0 != minute {
        *entry = (minute, 0);
    }
    entry.1 += 1;
    if entry.1 > ip_rate_limit_per_minute() {
        Err(rate_limited_response())
    } else {
        Ok(())
    }
}

fn rate_limited_response() -> Response {
    (
        StatusCode::TOO_MANY_REQUESTS,
        HeaderMap::from_iter([(
            HeaderName::from_static("retry-after"),
            HeaderValue::from_static("60"),
        )]),
        Body::from("rate limit exceeded"),
    )
        .into_response()
}

fn chrono_like_minute() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() / 60)
        .unwrap_or(0) as i64
}

fn header(value: &str) -> HeaderValue {
    HeaderValue::from_str(value).unwrap_or_else(|_| HeaderValue::from_static("invalid"))
}

/// W3C trace context: reuse a valid incoming `traceparent`, otherwise start a
/// new trace so every request carries a trace id across service boundaries.
fn traceparent_header(incoming: Option<&HeaderValue>) -> String {
    if let Some(value) = incoming.and_then(|value| value.to_str().ok())
        && is_valid_traceparent(value)
    {
        return value.to_string();
    }
    format!(
        "00-{}-{}-01",
        Uuid::new_v4().simple(),
        &Uuid::new_v4().simple().to_string()[..16]
    )
}

fn is_valid_traceparent(value: &str) -> bool {
    let parts: Vec<&str> = value.split('-').collect();
    parts.len() == 4
        && parts[0] == "00"
        && parts[1].len() == 32
        && parts[1].chars().all(|c| c.is_ascii_hexdigit())
        && parts[1] != "00000000000000000000000000000000"
        && parts[2].len() == 16
        && parts[2].chars().all(|c| c.is_ascii_hexdigit())
}

/// Map a public path to (upstream base, forwarded path).
/// - `/api/v1/<domain>/...` routes by the domain prefix, unchanged.
/// - `/platform/api/v1/...` is the platform-admin spelling of the same
///   contract the web console uses (`/api/v1/platform/...`): the prefix is
///   swapped and the segment spellings that differ between the two
///   conventions are translated (`tenants` -> `organizations`,
///   `billing/invoices` -> `invoices`, `monitoring/services` ->
///   `service-health`). Anything else forwards unchanged after the swap and
///   the upstream 404s if it does not exist.
fn resolve_route(routes: &[(&'static str, String)], path: &str) -> Option<(String, String)> {
    if let Some(rest) = path.strip_prefix("/platform/api/v1/") {
        let mapped =
            rest.strip_prefix("billing/invoices")
                .map(|tail| format!("invoices{tail}"))
                .or_else(|| {
                    rest.strip_prefix("monitoring/services")
                        .map(|tail| format!("service-health{tail}"))
                })
                .or_else(|| {
                    rest.strip_prefix("tenants")
                        .filter(|tail| tail.is_empty() || tail.starts_with('/'))
                        .map(|tail| {
                            // Database administration and module assignment exist
                            // only under /platform/tenants on the organization
                            // service; every other tenant sub-resource lives under
                            // /platform/organizations.
                            let tenant_scoped = tail.split('/').skip(2).any(|seg| {
                                matches!(seg, "database" | "verify-database" | "modules")
                            });
                            if tenant_scoped {
                                format!("tenants{tail}")
                            } else {
                                format!("organizations{tail}")
                            }
                        })
                })
                .unwrap_or_else(|| rest.to_string());
        let base = routes
            .iter()
            .find(|(prefix, _)| *prefix == "platform")?
            .1
            .clone();
        return Some((base, format!("/api/v1/platform/{mapped}")));
    }
    let segments: Vec<&str> = path.trim_matches('/').split('/').collect();
    if segments.len() >= 3 && segments[0] == "api" && segments[1] == "v1" {
        // Exception: `/organization/locations` and `/organization/designations`
        // were extracted into people-workforce but kept their public prefix for
        // API compatibility. Everything else under /organization belongs to the
        // organization service.
        let prefix = match (segments[2], segments.get(3).copied()) {
            ("organization", Some("locations" | "designations")) => "people-workforce",
            (prefix, _) => prefix,
        };
        let base = routes
            .iter()
            .find(|(route_prefix, _)| *route_prefix == prefix)?
            .1
            .clone();
        return Some((base, path.to_string()));
    }
    None
}

/// Service documentation endpoints merged by `/openapi.json`.
const DOC_SOURCES: &[(&str, &str)] = &[
    ("auth", "/api/v1/auth/openapi.json"),
    ("organization", "/api/v1/organization/openapi.json"),
    ("employees", "/api/v1/employees/openapi.json"),
    ("leave", "/api/v1/leave/openapi.json"),
    ("notifications", "/api/v1/notifications/openapi.json"),
    ("attendance", "/api/v1/attendance/openapi.json"),
    ("payroll", "/api/v1/payroll/openapi.json"),
    ("recruitment", "/api/v1/recruitment/openapi.json"),
    ("performance", "/api/v1/performance/openapi.json"),
    ("learning", "/api/v1/learning/openapi.json"),
    ("expenses", "/api/v1/expenses/openapi.json"),
    ("servicedesk", "/api/v1/servicedesk/openapi.json"),
    ("onboarding", "/api/v1/onboarding/openapi.json"),
    ("projects", "/api/v1/projects/openapi.json"),
    ("connect", "/api/v1/connect/openapi.json"),
    ("people-workforce", "/api/v1/people-workforce/openapi.json"),
    ("talent-hiring", "/api/v1/talent-hiring/openapi.json"),
    ("finance-payroll", "/api/v1/finance-payroll/openapi.json"),
    ("work-management", "/api/v1/work-management/openapi.json"),
    ("communications", "/api/v1/communications/openapi.json"),
    ("schools", "/api/v1/school-core/openapi.json"),
    ("students", "/api/v1/school-student/openapi.json"),
    ("health", "/api/v1/school-health/openapi.json"),
    ("pharmacy", "/api/v1/school-pharmacy/openapi.json"),
    ("reports", "/api/v1/school-reporting/openapi.json"),
];

async fn openapi_aggregate(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    // The aggregate discloses the whole API surface; require a bearer token
    // to be present (services still verify it themselves — the gateway only
    // gates anonymous harvesting here).
    let token = headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "));
    let Some(token) = token else {
        return (
            StatusCode::UNAUTHORIZED,
            axum::Json(serde_json::json!({
                "error": { "code": "AUTH_REQUIRED", "message": "authentication required" }
            })),
        )
            .into_response();
    };
    if state.edge.verify_token(token).is_err() {
        return (
            StatusCode::UNAUTHORIZED,
            axum::Json(serde_json::json!({
                "error": { "code": "INVALID_TOKEN", "message": "invalid or expired token" }
            })),
        )
            .into_response();
    }
    let ip = client_ip(
        peer.ip(),
        headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()),
        &state.trusted_proxies,
    );
    if let Err(response) = rate_limit(&state, ip.to_string()).await {
        return response;
    }
    let mut specs = Vec::new();
    let mut unavailable = Vec::new();
    for (key, doc_path) in DOC_SOURCES {
        let Some(base) = state
            .routes
            .iter()
            .find(|(prefix, _)| prefix == key)
            .map(|(_, url)| url.clone())
        else {
            unavailable.push(*key);
            continue;
        };
        let fetched = tokio::time::timeout(
            std::time::Duration::from_secs(2),
            state.http.get(format!("{base}{doc_path}")).send(),
        )
        .await;
        match fetched {
            Ok(Ok(resp)) if resp.status().is_success() => match resp.json().await {
                Ok(value) => specs.push(value),
                Err(_) => unavailable.push(key),
            },
            _ => unavailable.push(key),
        }
    }
    axum::Json(merge_specs(specs, &unavailable)).into_response()
}

/// Unified approval inbox: fan out to the domain services' own scoped list
/// endpoints with the caller's token, so every item returned is one the
/// caller is already authorized to see (and act on in the owning module).
/// Sources that fail are reported in `unavailable`, never silently dropped.
async fn approval_inbox(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    let authorization = headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .filter(|v| v.starts_with("Bearer "))
        .map(str::to_owned);
    let Some(authorization) = authorization else {
        return (
            StatusCode::UNAUTHORIZED,
            axum::Json(serde_json::json!({
                "error": { "code": "AUTH_REQUIRED", "message": "authentication required" }
            })),
        )
            .into_response();
    };
    let token = authorization.trim_start_matches("Bearer ");
    if state.edge.verify_token(token).is_err() {
        return (
            StatusCode::UNAUTHORIZED,
            axum::Json(serde_json::json!({
                "error": { "code": "INVALID_TOKEN", "message": "invalid or expired token" }
            })),
        )
            .into_response();
    }
    let ip = client_ip(
        peer.ip(),
        headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()),
        &state.trusted_proxies,
    );
    if let Err(response) = rate_limit(&state, ip.to_string()).await {
        return response;
    }
    // (kind, gateway route key, scoped pending-list path, module page href)
    const SOURCES: &[(&str, &str, &str, &str)] = &[
        (
            "leave",
            "leave",
            "/api/v1/leave/applications?status=pending&per_page=50",
            "/leave",
        ),
        (
            "attendance_correction",
            "attendance",
            "/api/v1/attendance/corrections?status=pending&per_page=50",
            "/attendance",
        ),
        (
            "expense",
            "expenses",
            "/api/v1/expenses/claims?status=submitted&per_page=50",
            "/expenses",
        ),
    ];
    let mut handles = Vec::with_capacity(SOURCES.len());
    for (kind, key, path, href) in SOURCES {
        let base = state
            .routes
            .iter()
            .find(|(prefix, _)| prefix == key)
            .map(|(_, url)| url.clone());
        let http = state.http.clone();
        let authorization = authorization.clone();
        let kind = *kind;
        let path = *path;
        let href = *href;
        handles.push(tokio::spawn(async move {
            let Some(base) = base else {
                return (kind, None);
            };
            let fetched = tokio::time::timeout(
                std::time::Duration::from_secs(3),
                http.get(format!("{base}{path}"))
                    .header("authorization", authorization)
                    .send(),
            )
            .await;
            let items = match fetched {
                Ok(Ok(resp)) if resp.status().is_success() => resp
                    .json::<serde_json::Value>()
                    .await
                    .ok()
                    .and_then(|body| body.get("data").and_then(|d| d.as_array()).cloned()),
                _ => None,
            };
            let normalized = items.map(|rows| {
                rows.iter()
                    .filter_map(|row| normalize_approval(kind, href, row))
                    .collect::<Vec<_>>()
            });
            (kind, normalized)
        }));
    }
    let mut items: Vec<serde_json::Value> = Vec::new();
    let mut counts = serde_json::Map::new();
    let mut unavailable: Vec<&str> = Vec::new();
    for handle in handles {
        match handle.await {
            Ok((kind, Some(rows))) => {
                counts.insert(kind.to_string(), serde_json::json!(rows.len()));
                items.extend(rows);
            }
            Ok((kind, None)) => unavailable.push(kind),
            Err(_) => unavailable.push("unknown"),
        }
    }
    items.sort_by(|a, b| {
        let ca = a.get("created_at").and_then(|v| v.as_str()).unwrap_or("");
        let cb = b.get("created_at").and_then(|v| v.as_str()).unwrap_or("");
        cb.cmp(ca)
    });
    axum::Json(serde_json::json!({
        "data": { "items": items, "counts": counts, "unavailable": unavailable }
    }))
    .into_response()
}

fn normalize_approval(
    kind: &str,
    href: &str,
    row: &serde_json::Value,
) -> Option<serde_json::Value> {
    let id = row.get("id")?.as_str()?;
    let text = |field: &str| row.get(field).and_then(|v| v.as_str()).unwrap_or("");
    // Decimal fields may serialize as strings or numbers depending on the
    // owning service's DTO; accept both for display fields.
    let num = |field: &str| match row.get(field) {
        Some(serde_json::Value::String(s)) => s.clone(),
        Some(v @ serde_json::Value::Number(_)) => v.to_string(),
        _ => "?".to_string(),
    };
    let (title, subtitle) = match kind {
        "leave" => (
            "Leave request".to_string(),
            format!(
                "{} → {} · {} day(s){}",
                text("start_date"),
                text("end_date"),
                num("days"),
                if text("reason").is_empty() {
                    String::new()
                } else {
                    format!(" · {}", text("reason"))
                }
            ),
        ),
        "attendance_correction" => (
            "Attendance correction".to_string(),
            if text("reason").is_empty() {
                format!("{} → {}", text("requested_in"), text("requested_out"))
            } else {
                text("reason").to_string()
            },
        ),
        "expense" => (
            if text("title").is_empty() {
                "Expense claim".to_string()
            } else {
                text("title").to_string()
            },
            format!("{} {}", text("currency"), num("total_amount")),
        ),
        _ => return None,
    };
    Some(serde_json::json!({
        "kind": kind,
        "id": id,
        "title": title,
        "subtitle": subtitle,
        "employee_id": row.get("employee_id"),
        "created_at": row.get("created_at"),
        "href": href,
    }))
}

/// Merge per-service OpenAPI documents: paths are disjoint (each path starts
/// with its domain prefix), shared component schemas are identical by
/// construction and the first one wins.
fn merge_specs(specs: Vec<serde_json::Value>, unavailable: &[&str]) -> serde_json::Value {
    let mut paths = serde_json::Map::new();
    let mut schemas = serde_json::Map::new();
    for spec in &specs {
        if let Some(p) = spec.get("paths").and_then(|v| v.as_object()) {
            for (path, ops) in p {
                paths.entry(path.clone()).or_insert_with(|| ops.clone());
            }
        }
        if let Some(s) = spec
            .get("components")
            .and_then(|c| c.get("schemas"))
            .and_then(|v| v.as_object())
        {
            for (name, schema) in s {
                schemas
                    .entry(name.clone())
                    .or_insert_with(|| schema.clone());
            }
        }
    }
    serde_json::json!({
        "openapi": "3.0.3",
        "info": {
            "title": "MyHRMS API",
            "version": "1.0.0",
            "description": "Aggregated from each domain service's own OpenAPI document by the gateway. Unavailable services are listed in x-unavailable-services."
        },
        "servers": [{ "url": "/" }],
        "components": {
            "securitySchemes": {
                "bearerAuth": { "type": "http", "scheme": "bearer", "bearerFormat": "JWT" }
            },
            "schemas": schemas,
        },
        "security": [{ "bearerAuth": [] }],
        "paths": paths,
        "x-unavailable-services": unavailable,
    })
}

fn with_request_id(mut response: Response, request_id: &str) -> Response {
    response
        .headers_mut()
        .insert("x-request-id", header(request_id));
    response
}

#[cfg(test)]
mod tests {
    use super::*;

    fn routes() -> Vec<(&'static str, String)> {
        vec![
            ("auth", "http://auth:8081".into()),
            ("sessions", "http://auth:8081".into()),
            ("organizations", "http://org:8082".into()),
            ("platform", "http://org:8082".into()),
            ("employees", "http://emp:8083".into()),
            ("schools", "http://school-core:8095".into()),
            ("classes", "http://school-core:8095".into()),
            ("sections", "http://school-core:8095".into()),
            ("academic-years", "http://school-core:8095".into()),
            ("students", "http://school-student:8096".into()),
            ("health", "http://school-health:8097".into()),
            ("pharmacy", "http://school-pharmacy:8098".into()),
            ("reports", "http://school-reporting:8099".into()),
        ]
    }

    #[test]
    fn api_v1_routes_by_domain_prefix_unchanged() {
        let r = routes();
        assert_eq!(
            resolve_route(&r, "/api/v1/employees/abc/history"),
            Some((
                "http://emp:8083".into(),
                "/api/v1/employees/abc/history".into()
            ))
        );
        assert_eq!(
            resolve_route(&r, "/api/v1/organizations"),
            Some(("http://org:8082".into(), "/api/v1/organizations".into()))
        );
        assert_eq!(
            resolve_route(&r, "/api/v1/sessions/xyz"),
            Some(("http://auth:8081".into(), "/api/v1/sessions/xyz".into()))
        );
        assert_eq!(resolve_route(&r, "/api/v1/unknown/x"), None);
        assert_eq!(resolve_route(&r, "/health/live"), None);
        // School Health deployables route by their public prefixes.
        assert_eq!(
            resolve_route(&r, "/api/v1/schools/abc"),
            Some((
                "http://school-core:8095".into(),
                "/api/v1/schools/abc".into()
            ))
        );
        assert_eq!(
            resolve_route(&r, "/api/v1/classes/abc/sections"),
            Some((
                "http://school-core:8095".into(),
                "/api/v1/classes/abc/sections".into()
            ))
        );
        assert_eq!(
            resolve_route(&r, "/api/v1/students/abc/enrollments"),
            Some((
                "http://school-student:8096".into(),
                "/api/v1/students/abc/enrollments".into()
            ))
        );
        assert_eq!(
            resolve_route(&r, "/api/v1/health/camps"),
            Some((
                "http://school-health:8097".into(),
                "/api/v1/health/camps".into()
            ))
        );
        assert_eq!(
            resolve_route(&r, "/api/v1/pharmacy/stock/receipts"),
            Some((
                "http://school-pharmacy:8098".into(),
                "/api/v1/pharmacy/stock/receipts".into()
            ))
        );
        assert_eq!(
            resolve_route(&r, "/api/v1/reports/dashboard"),
            Some((
                "http://school-reporting:8099".into(),
                "/api/v1/reports/dashboard".into()
            ))
        );
    }

    #[test]
    fn platform_spelling_rewrites_to_existing_contract() {
        let r = routes();
        assert_eq!(
            resolve_route(&r, "/platform/api/v1/tenants"),
            Some((
                "http://org:8082".into(),
                "/api/v1/platform/organizations".into()
            ))
        );
        assert_eq!(
            resolve_route(&r, "/platform/api/v1/tenants/abc/provision"),
            Some((
                "http://org:8082".into(),
                "/api/v1/platform/organizations/abc/provision".into()
            ))
        );
        assert_eq!(
            resolve_route(&r, "/platform/api/v1/billing/invoices"),
            Some(("http://org:8082".into(), "/api/v1/platform/invoices".into()))
        );
        assert_eq!(
            resolve_route(&r, "/platform/api/v1/monitoring/services"),
            Some((
                "http://org:8082".into(),
                "/api/v1/platform/service-health".into()
            ))
        );
        assert_eq!(
            resolve_route(&r, "/platform/api/v1/subscriptions"),
            Some((
                "http://org:8082".into(),
                "/api/v1/platform/subscriptions".into()
            ))
        );
        // "tenants2" is not the tenants segment and must not be mangled
        // beyond the prefix swap.
        assert_eq!(
            resolve_route(&r, "/platform/api/v1/tenants2"),
            Some(("http://org:8082".into(), "/api/v1/platform/tenants2".into()))
        );
    }

    #[test]
    fn platform_tenant_database_and_module_paths_keep_the_tenants_prefix() {
        let r = routes();
        assert_eq!(
            resolve_route(&r, "/platform/api/v1/tenants/abc/database"),
            Some((
                "http://org:8082".into(),
                "/api/v1/platform/tenants/abc/database".into()
            ))
        );
        assert_eq!(
            resolve_route(&r, "/platform/api/v1/tenants/abc/verify-database"),
            Some((
                "http://org:8082".into(),
                "/api/v1/platform/tenants/abc/verify-database".into()
            ))
        );
        assert_eq!(
            resolve_route(&r, "/platform/api/v1/tenants/abc/modules"),
            Some((
                "http://org:8082".into(),
                "/api/v1/platform/tenants/abc/modules".into()
            ))
        );
    }

    #[test]
    fn organization_locations_and_designations_route_to_people_workforce() {
        let r = vec![
            ("organization", "http://org:8082".to_string()),
            ("people-workforce", "http://people:8083".to_string()),
        ];
        assert_eq!(
            resolve_route(&r, "/api/v1/organization/locations"),
            Some((
                "http://people:8083".into(),
                "/api/v1/organization/locations".into()
            ))
        );
        assert_eq!(
            resolve_route(&r, "/api/v1/organization/designations/abc"),
            Some((
                "http://people:8083".into(),
                "/api/v1/organization/designations/abc".into()
            ))
        );
        // Everything else under /organization stays with the organization service.
        assert_eq!(
            resolve_route(&r, "/api/v1/organization/companies"),
            Some((
                "http://org:8082".into(),
                "/api/v1/organization/companies".into()
            ))
        );
    }

    #[test]
    fn normalize_approval_shapes_each_kind() {
        let leave = serde_json::json!({
            "id": "abc", "employee_id": "emp-1", "start_date": "2026-12-21",
            "end_date": "2026-12-24", "days": 4, "reason": "Family", "created_at": "2026-12-15T00:00:00Z"
        });
        let item = normalize_approval("leave", "/leave", &leave).unwrap();
        assert_eq!(item["title"], "Leave request");
        assert_eq!(
            item["subtitle"],
            "2026-12-21 → 2026-12-24 · 4 day(s) · Family"
        );
        assert_eq!(item["href"], "/leave");

        let expense = serde_json::json!({
            "id": "exp-1", "title": "Taxi", "currency": "INR", "total_amount": "250.00",
            "created_at": "2026-12-14T00:00:00Z"
        });
        let item = normalize_approval("expense", "/expenses", &expense).unwrap();
        assert_eq!(item["title"], "Taxi");
        assert_eq!(item["subtitle"], "INR 250.00");

        assert!(normalize_approval("leave", "/leave", &serde_json::json!({"no_id": 1})).is_none());
    }

    #[test]
    fn merge_specs_combines_disjoint_paths_and_reports_unavailable() {
        let a = serde_json::json!({
            "paths": { "/api/v1/auth/login": {"post": {}} },
            "components": {"schemas": {"Error": {"type": "object"}}}
        });
        let b = serde_json::json!({
            "paths": { "/api/v1/employees": {"get": {}} },
            "components": {"schemas": {"Error": {"type": "string"}}}
        });
        let merged = merge_specs(vec![a, b], &["payroll"]);
        let paths = merged["paths"].as_object().unwrap();
        assert_eq!(paths.len(), 2);
        assert!(paths.contains_key("/api/v1/employees"));
        // First schema wins (shared schemas are identical by construction).
        assert_eq!(merged["components"]["schemas"]["Error"]["type"], "object");
        assert_eq!(
            merged["x-unavailable-services"],
            serde_json::json!(["payroll"])
        );
    }

    fn ip(s: &str) -> IpAddr {
        s.parse().unwrap()
    }

    #[test]
    fn untrusted_peer_ignores_spoofed_forwarded_for() {
        let trusted = vec![ip("10.0.0.2")];
        assert_eq!(
            client_ip(ip("203.0.113.9"), Some("198.51.100.1"), &trusted),
            ip("203.0.113.9")
        );
        // And with nobody trusted (the default), the peer always wins.
        assert_eq!(
            client_ip(ip("203.0.113.9"), Some("198.51.100.1"), &[]),
            ip("203.0.113.9")
        );
    }

    #[test]
    fn trusted_proxy_chain_walks_to_first_untrusted_hop() {
        let trusted = vec![ip("10.0.0.2"), ip("10.0.0.3")];
        // Client prepended a fake entry; the connection actually arrived
        // from 198.51.100.1 via two trusted proxies.
        assert_eq!(
            client_ip(
                ip("10.0.0.3"),
                Some("192.0.2.55, 198.51.100.1, 10.0.0.2"),
                &trusted
            ),
            ip("198.51.100.1")
        );
        // Single trusted proxy, single hop.
        assert_eq!(
            client_ip(ip("10.0.0.2"), Some("198.51.100.1"), &trusted),
            ip("198.51.100.1")
        );
        // Every hop trusted: fall back to the leftmost claimed origin.
        assert_eq!(
            client_ip(ip("10.0.0.3"), Some("10.0.0.2, 10.0.0.3"), &trusted),
            ip("10.0.0.2")
        );
        // Trusted peer but garbage chain: keep the peer.
        assert_eq!(
            client_ip(ip("10.0.0.2"), Some("not-an-ip, garbage"), &trusted),
            ip("10.0.0.2")
        );
        assert_eq!(client_ip(ip("10.0.0.2"), None, &trusted), ip("10.0.0.2"));
    }

    #[test]
    fn trusted_proxy_list_parses_and_skips_garbage() {
        assert_eq!(parse_trusted_proxies(""), Vec::<IpAddr>::new());
        assert_eq!(
            parse_trusted_proxies(" 10.0.0.2, 2001:db8::1 ,bogus,"),
            vec![ip("10.0.0.2"), ip("2001:db8::1")]
        );
    }
}
