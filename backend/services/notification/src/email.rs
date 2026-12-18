//! Email delivery for notifications.
//!
//! In-app notifications are always written; email is a best-effort extra
//! channel. A transport must report failure honestly instead of pretending to
//! deliver, so the worker can log it without touching the in-app row.

use std::future::Future;
use std::pin::Pin;
use std::sync::Once;
use std::time::Duration;

use serde::Serialize;

/// Delivers one notification email.
///
/// The boxed future keeps the trait object-safe without an `async-trait`
/// dependency; implementations are expected to be cheap to construct and
/// reusable across sends.
pub trait EmailTransport: Send + Sync {
    fn send<'a>(
        &'a self,
        to: &'a str,
        subject: &'a str,
        body: &'a str,
    ) -> Pin<Box<dyn Future<Output = Result<(), String>> + Send + 'a>>;
}

#[derive(Serialize)]
struct EmailPayload<'a> {
    to: &'a str,
    subject: &'a str,
    body: &'a str,
}

/// HTTP email provider: POSTs JSON `{"to","subject","body"}` to the configured
/// endpoint, with `Authorization: Bearer <key>` when a key is set. This models
/// an SES relay or any compatible transactional-email bridge.
pub struct HttpEmailTransport {
    client: reqwest::Client,
    url: String,
    api_key: Option<String>,
}

impl HttpEmailTransport {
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

impl EmailTransport for HttpEmailTransport {
    fn send<'a>(
        &'a self,
        to: &'a str,
        subject: &'a str,
        body: &'a str,
    ) -> Pin<Box<dyn Future<Output = Result<(), String>> + Send + 'a>> {
        Box::pin(async move {
            let mut request = self
                .client
                .post(&self.url)
                .json(&EmailPayload { to, subject, body });
            if let Some(api_key) = &self.api_key {
                request = request.bearer_auth(api_key);
            }
            let response = request
                .send()
                .await
                .map_err(|error| format!("email request failed: {error}"))?;
            if response.status().is_success() {
                Ok(())
            } else {
                Err(format!("email provider returned {}", response.status()))
            }
        })
    }
}

/// Used when no provider is configured. It never pretends to send: the first
/// attempt logs once at debug level and every attempt returns a clear error.
pub struct DisabledEmailTransport {
    logged: Once,
}

impl Default for DisabledEmailTransport {
    fn default() -> Self {
        Self {
            logged: Once::new(),
        }
    }
}

impl EmailTransport for DisabledEmailTransport {
    fn send<'a>(
        &'a self,
        _to: &'a str,
        _subject: &'a str,
        _body: &'a str,
    ) -> Pin<Box<dyn Future<Output = Result<(), String>> + Send + 'a>> {
        Box::pin(async move {
            self.logged.call_once(|| {
                tracing::debug!(
                    "EMAIL_API_URL is not set; email delivery is disabled (in-app notifications continue)"
                );
            });
            Err("email provider is not configured".to_owned())
        })
    }
}

/// The transport selected by the environment: HTTP when `EMAIL_API_URL` is
/// set, otherwise the honest disabled transport.
pub fn from_env() -> Box<dyn EmailTransport> {
    match std::env::var("EMAIL_API_URL") {
        Ok(url) if !url.trim().is_empty() => Box::new(HttpEmailTransport::new(
            url.trim().to_owned(),
            std::env::var("EMAIL_API_KEY")
                .ok()
                .filter(|key| !key.trim().is_empty()),
        )),
        _ => Box::new(DisabledEmailTransport::default()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn disabled_transport_reports_missing_configuration() {
        let transport = DisabledEmailTransport::default();
        let error = transport
            .send("ada@acme.test", "Subject", "Body")
            .await
            .unwrap_err();
        assert_eq!(error, "email provider is not configured");
    }
}
