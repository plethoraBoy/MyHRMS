use axum::Router;
use axum::body::{Body, to_bytes};
use axum::extract::{ConnectInfo, Request, State};
use axum::http::{HeaderMap, HeaderName, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::any;
use std::net::SocketAddr;
use std::sync::Arc;
use tower_http::cors::{Any, CorsLayer};
use uuid::Uuid;

const MAX_BODY_BYTES: usize = 1024 * 1024;
const RATE_LIMIT_PER_MINUTE: i64 = 120;

#[derive(Clone)]
struct AppState {
    http: reqwest::Client,
    redis: redis::Client,
    routes: Arc<Vec<(&'static str, String)>>,
    /// Per-instance limiter used only while Redis is unreachable.
    fallback: Arc<std::sync::Mutex<std::collections::HashMap<String, (i64, i64)>>>,
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .with_max_level(tracing::Level::INFO)
        .init();

    let state = AppState {
        http: reqwest::Client::new(),
        redis: redis::Client::open(
            std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://localhost:6379".into()),
        )?,
        routes: Arc::new(vec![
            ("auth", env_or("AUTH_URL", "http://auth:8081")),
            (
                "organization",
                env_or("ORG_URL", "http://organization:8082"),
            ),
            // Platform control-plane endpoints are served by the organization service.
            ("platform", env_or("ORG_URL", "http://organization:8082")),
            ("employees", env_or("EMPLOYEE_URL", "http://employee:8083")),
            ("leave", env_or("LEAVE_URL", "http://leave:8084")),
            (
                "notifications",
                env_or("NOTIFICATION_URL", "http://notification:8085"),
            ),
            (
                "attendance",
                env_or("ATTENDANCE_URL", "http://attendance:8086"),
            ),
            ("payroll", env_or("PAYROLL_URL", "http://payroll:8087")),
            (
                "recruitment",
                env_or("RECRUITMENT_URL", "http://recruitment:8088"),
            ),
            (
                "performance",
                env_or("PERFORMANCE_URL", "http://performance:8089"),
            ),
            ("learning", env_or("LEARNING_URL", "http://learning:8090")),
            ("expenses", env_or("EXPENSE_URL", "http://expense:8091")),
            (
                "servicedesk",
                env_or("SERVICEDESK_URL", "http://servicedesk:8092"),
            ),
            (
                "onboarding",
                env_or("ONBOARDING_URL", "http://onboarding:8093"),
            ),
            // Expansion modules hosted by the organization service.
            ("assets", env_or("ORG_URL", "http://organization:8082")),
            ("workforce", env_or("ORG_URL", "http://organization:8082")),
            ("documents", env_or("ORG_URL", "http://organization:8082")),
            ("ai", env_or("ORG_URL", "http://organization:8082")),
            ("forms", env_or("ORG_URL", "http://organization:8082")),
            ("reports", env_or("ORG_URL", "http://organization:8082")),
            ("dashboards", env_or("ORG_URL", "http://organization:8082")),
            ("workflows", env_or("ORG_URL", "http://organization:8082")),
            (
                "workflow-instances",
                env_or("ORG_URL", "http://organization:8082"),
            ),
        ]),
        fallback: Arc::new(std::sync::Mutex::new(std::collections::HashMap::new())),
    };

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
        .route("/metrics", any(|| async { "hrms_gateway_up 1\n" }))
        .route("/", any(proxy))
        .route("/{*path}", any(proxy))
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

    if let Err(response) = rate_limit(&state, peer.ip().to_string()).await {
        let mut response = response;
        response
            .headers_mut()
            .insert("x-request-id", header(&request_id));
        return response;
    }

    let (parts, body) = request.into_parts();
    let segments: Vec<&str> = parts.uri.path().trim_matches('/').split('/').collect();
    let base = if segments.len() >= 3 && segments[0] == "api" && segments[1] == "v1" {
        state
            .routes
            .iter()
            .find(|(prefix, _)| *prefix == segments[2])
            .map(|(_, url)| url.clone())
    } else {
        None
    };
    let Some(base) = base else {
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

    let mut outgoing = state
        .http
        .request(
            parts.method.clone(),
            format!(
                "{}{}",
                base,
                parts
                    .uri
                    .path_and_query()
                    .map(|p| p.as_str())
                    .unwrap_or("/")
            ),
        )
        .header("x-request-id", &request_id);

    for (name, value) in parts.headers.iter() {
        if matches!(
            name.as_str(),
            // Forwarded-address headers are set below from the real peer; a
            // client-supplied value must never reach the services (IP allowlists
            // trust it).
            "host"
                | "content-length"
                | "connection"
                | "traceparent"
                | "x-forwarded-for"
                | "x-real-ip"
        ) {
            continue;
        }
        outgoing = outgoing.header(name.clone(), value.clone());
    }
    outgoing = outgoing.header(
        "traceparent",
        traceparent_header(parts.headers.get("traceparent")),
    );
    if let Ok(value) = peer.ip().to_string().parse::<HeaderValue>() {
        outgoing = outgoing.header("x-forwarded-for", value);
    }

    let response = match outgoing.body(bytes.to_vec()).send().await {
        Ok(response) => response,
        Err(e) => {
            tracing::error!(error = %e, %request_id, "upstream request failed");
            return with_request_id(
                (StatusCode::BAD_GATEWAY, Body::from("upstream unavailable")).into_response(),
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
    if count > RATE_LIMIT_PER_MINUTE {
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
    if entry.1 > RATE_LIMIT_PER_MINUTE {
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

fn with_request_id(mut response: Response, request_id: &str) -> Response {
    response
        .headers_mut()
        .insert("x-request-id", header(request_id));
    response
}
