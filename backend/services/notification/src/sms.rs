//! SMS delivery for notifications.
//!
//! In-app notifications are always written; SMS is a best-effort extra
//! channel. A transport must report failure honestly instead of pretending to
//! deliver, so the worker can log it without touching the in-app row.
//!
//! Recipient numbers would come from a `phone` field on `auth.users`. The
//! current schema has no such column, so the worker finds no number and never
//! attempts an SMS; the lookup reads the row as JSON so adding the column later
//! enables delivery without code changes.

use std::future::Future;
use std::pin::Pin;
use std::sync::Once;
use std::time::Duration;

use serde::Serialize;

/// Delivers one notification SMS.
///
/// The boxed future keeps the trait object-safe without an `async-trait`
/// dependency; implementations are expected to be cheap to construct and
/// reusable across sends.
pub trait SmsTransport: Send + Sync {
    fn send<'a>(
        &'a self,
        to: &'a str,
        message: &'a str,
    ) -> Pin<Box<dyn Future<Output = Result<(), String>> + Send + 'a>>;
}

#[derive(Serialize)]
struct SmsPayload<'a> {
    to: &'a str,
    message: &'a str,
}

/// HTTP SMS provider: POSTs JSON `{"to","message"}` to the configured
/// endpoint, with `Authorization: Bearer <key>` when a key is set. This models
/// a Twilio-style gateway or any compatible transactional-SMS bridge.
pub struct HttpSmsTransport {
    client: reqwest::Client,
    url: String,
    api_key: Option<String>,
}

impl HttpSmsTransport {
    pub fn new(url: impl Into<String>, api_key: Option<String>) -> Self {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            client,
            url: url.into(),
            api_key,
        }
    }
}

impl SmsTransport for HttpSmsTransport {
    fn send<'a>(
        &'a self,
        to: &'a str,
        message: &'a str,
    ) -> Pin<Box<dyn Future<Output = Result<(), String>> + Send + 'a>> {
        Box::pin(async move {
            let mut request = self
                .client
                .post(&self.url)
                .json(&SmsPayload { to, message });
            if let Some(api_key) = &self.api_key {
                request = request.bearer_auth(api_key);
            }
            let response = request
                .send()
                .await
                .map_err(|error| format!("SMS request failed: {error}"))?;
            if response.status().is_success() {
                Ok(())
            } else {
                Err(format!("SMS provider returned {}", response.status()))
            }
        })
    }
}

/// Used when no provider is configured. It never pretends to send: the first
/// attempt logs once at debug level and every attempt returns a clear error.
pub struct DisabledSmsTransport {
    logged: Once,
}

impl Default for DisabledSmsTransport {
    fn default() -> Self {
        Self {
            logged: Once::new(),
        }
    }
}

impl SmsTransport for DisabledSmsTransport {
    fn send<'a>(
        &'a self,
        _to: &'a str,
        _message: &'a str,
    ) -> Pin<Box<dyn Future<Output = Result<(), String>> + Send + 'a>> {
        Box::pin(async move {
            self.logged.call_once(|| {
                tracing::debug!(
                    "SMS_API_URL is not set; SMS delivery is disabled (in-app notifications continue)"
                );
            });
            Err("SMS provider is not configured".to_owned())
        })
    }
}

/// The transport selected by the environment: HTTP when `SMS_API_URL` is set,
/// otherwise the honest disabled transport.
pub fn from_env() -> Box<dyn SmsTransport> {
    match std::env::var("SMS_API_URL") {
        Ok(url) if !url.trim().is_empty() => Box::new(HttpSmsTransport::new(
            url.trim().to_owned(),
            std::env::var("SMS_API_KEY")
                .ok()
                .filter(|key| !key.trim().is_empty()),
        )),
        _ => Box::new(DisabledSmsTransport::default()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn disabled_transport_reports_missing_configuration() {
        let transport = DisabledSmsTransport::default();
        let error = transport.send("+15550100", "Message").await.unwrap_err();
        assert_eq!(error, "SMS provider is not configured");
    }
}
