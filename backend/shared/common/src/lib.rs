use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde::{Deserialize, Serialize};

/// Stable machine-readable error codes shared by every service.
#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    #[error("authentication required")]
    Unauthorized,
    #[error("permission denied")]
    Forbidden,
    #[error("resource not found")]
    NotFound,
    #[error("{0}")]
    Conflict(String),
    #[error("{0}")]
    Validation(String),
    #[error("{0}")]
    Locked(String),
    #[error("multi-factor authentication code required")]
    MfaRequired,
    #[error("internal server error")]
    Internal,
}

impl ApiError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Unauthorized => "AUTH_REQUIRED",
            Self::Forbidden => "FORBIDDEN",
            Self::NotFound => "NOT_FOUND",
            Self::Conflict(_) => "CONFLICT",
            Self::Validation(_) => "VALIDATION_ERROR",
            Self::Locked(_) => "ACCOUNT_LOCKED",
            Self::MfaRequired => "MFA_REQUIRED",
            Self::Internal => "INTERNAL_ERROR",
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let status = match self {
            Self::Unauthorized => StatusCode::UNAUTHORIZED,
            Self::Forbidden => StatusCode::FORBIDDEN,
            Self::NotFound => StatusCode::NOT_FOUND,
            Self::Conflict(_) => StatusCode::CONFLICT,
            Self::Validation(_) => StatusCode::UNPROCESSABLE_ENTITY,
            Self::Locked(_) => StatusCode::TOO_MANY_REQUESTS,
            Self::MfaRequired => StatusCode::UNAUTHORIZED,
            Self::Internal => StatusCode::INTERNAL_SERVER_ERROR,
        };
        if status.is_server_error() {
            tracing::error!(code = self.code(), "request failed");
        } else {
            tracing::debug!(code = self.code(), "request rejected");
        }
        let body = serde_json::json!({
            "error": {
                "code": self.code(),
                "message": self.to_string()
            }
        });
        (status, Json(body)).into_response()
    }
}

pub type ApiResult<T> = Result<T, ApiError>;

/// One structured access log per request, carrying the gateway's correlation id
/// and the measured latency. Install as an outer layer in every service router.
pub async fn request_log(
    request: axum::extract::Request,
    next: axum::middleware::Next,
) -> axum::response::Response {
    let started = std::time::Instant::now();
    let method = request.method().clone();
    let path = request.uri().path().to_string();
    let request_id = request
        .headers()
        .get("x-request-id")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("-")
        .to_string();
    let trace_id = request
        .headers()
        .get("traceparent")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split('-').nth(1))
        .unwrap_or("-")
        .to_string();
    let response = next.run(request).await;
    let status = response.status().as_u16();
    let latency_ms = started.elapsed().as_millis() as u64;
    if status >= 500 {
        tracing::error!(%method, %path, %request_id, %trace_id, status, latency_ms, "request failed");
    } else if status >= 400 {
        tracing::warn!(%method, %path, %request_id, %trace_id, status, latency_ms, "request rejected");
    } else {
        tracing::info!(%method, %path, %request_id, %trace_id, status, latency_ms, "request completed");
    }
    response
}

/// Caps how long one request may run. Configurable because backup, restore and
/// payroll operations legitimately take longer than ordinary API calls.
pub async fn request_timeout(
    request: axum::extract::Request,
    next: axum::middleware::Next,
) -> axum::response::Response {
    use axum::response::IntoResponse;

    let seconds: u64 = std::env::var("REQUEST_TIMEOUT_SECONDS")
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(120);
    match tokio::time::timeout(std::time::Duration::from_secs(seconds), next.run(request)).await {
        Ok(response) => response,
        Err(_) => {
            tracing::error!(seconds, "request timed out");
            (axum::http::StatusCode::GATEWAY_TIMEOUT, "request timed out").into_response()
        }
    }
}

#[derive(Serialize, Deserialize)]
pub struct ApiResponse<T> {
    pub data: T,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub meta: Option<serde_json::Value>,
}

impl<T> ApiResponse<T> {
    pub fn new(data: T) -> Self {
        Self { data, meta: None }
    }

    pub fn with_meta(data: T, meta: serde_json::Value) -> Self {
        Self {
            data,
            meta: Some(meta),
        }
    }
}

fn default_page() -> i64 {
    1
}
fn default_per_page() -> i64 {
    50
}

/// Query strings deliver every value as text (especially through `#[serde(flatten)]`),
/// so accept both `page=2` and a JSON-style integer.
fn string_or_int<'de, D>(deserializer: D) -> Result<i64, D::Error>
where
    D: serde::Deserializer<'de>,
{
    struct Visitor;
    impl serde::de::Visitor<'_> for Visitor {
        type Value = i64;

        fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
            f.write_str("an integer or a numeric string")
        }
        fn visit_i64<E: serde::de::Error>(self, value: i64) -> Result<i64, E> {
            Ok(value)
        }
        fn visit_u64<E: serde::de::Error>(self, value: u64) -> Result<i64, E> {
            Ok(value as i64)
        }
        fn visit_str<E: serde::de::Error>(self, value: &str) -> Result<i64, E> {
            value.parse().map_err(E::custom)
        }
    }
    deserializer.deserialize_any(Visitor)
}

#[derive(Debug, Clone, Deserialize)]
pub struct PageRequest {
    #[serde(default = "default_page", deserialize_with = "string_or_int")]
    pub page: i64,
    #[serde(default = "default_per_page", deserialize_with = "string_or_int")]
    pub per_page: i64,
}

impl PageRequest {
    pub fn validated(&self) -> ApiResult<(i64, i64)> {
        if !(1..=100).contains(&self.page) || !(1..=200).contains(&self.per_page) {
            return Err(ApiError::Validation(
                "page must be 1..=100 and per_page 1..=200".into(),
            ));
        }
        Ok((self.page, self.per_page))
    }

    pub fn offset(&self) -> i64 {
        (self.page - 1) * self.per_page
    }
}

pub fn non_empty(value: &str, field: &str) -> ApiResult<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(ApiError::Validation(format!("{field} is required")));
    }
    Ok(trimmed.to_owned())
}

pub fn valid_uuid(value: uuid::Uuid, field: &str) -> ApiResult<uuid::Uuid> {
    if value.is_nil() {
        return Err(ApiError::Validation(format!("{field} is invalid")));
    }
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn page_request_accepts_numeric_strings() {
        let req: PageRequest = serde_json::from_value(serde_json::json!({
            "page": "2", "per_page": "25"
        }))
        .unwrap();
        assert_eq!(req.validated().unwrap(), (2, 25));
    }

    #[test]
    fn page_request_defaults_and_rejects_out_of_range() {
        let req: PageRequest = serde_json::from_value(serde_json::json!({})).unwrap();
        assert_eq!((req.page, req.per_page), (1, 50));
        let bad: PageRequest =
            serde_json::from_value(serde_json::json!({ "page": 0, "per_page": 500 })).unwrap();
        assert!(bad.validated().is_err());
    }
}
