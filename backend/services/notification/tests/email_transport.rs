//! Transport-level tests against a stub HTTP email provider.

use std::sync::{Arc, Mutex};

use axum::Router;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::routing::post;
use hrms_notification::email::{DisabledEmailTransport, EmailTransport, HttpEmailTransport};
use serde_json::Value;

#[derive(Clone, Default)]
struct Captured(Arc<Mutex<Vec<(HeaderMap, String)>>>);

async fn record(State(captured): State<Captured>, headers: HeaderMap, body: String) -> StatusCode {
    captured.0.lock().unwrap().push((headers, body));
    StatusCode::OK
}

async fn stub_server() -> (String, Captured) {
    let captured = Captured::default();
    let app = Router::new()
        .route("/email", post(record))
        .with_state(captured.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (format!("http://{addr}/email"), captured)
}

#[tokio::test]
async fn http_transport_posts_payload_with_bearer() {
    let (url, captured) = stub_server().await;
    let transport = HttpEmailTransport::new(url, Some("secret-key".into()));

    transport
        .send(
            "ada@acme.test",
            "Leave approved",
            "Your leave was approved.",
        )
        .await
        .unwrap();

    let captured = captured.0.lock().unwrap();
    assert_eq!(captured.len(), 1);
    let (headers, body) = &captured[0];
    assert_eq!(
        headers.get("authorization").unwrap().to_str().unwrap(),
        "Bearer secret-key"
    );
    assert_eq!(
        headers.get("content-type").unwrap().to_str().unwrap(),
        "application/json"
    );
    let body: Value = serde_json::from_str(body).unwrap();
    assert_eq!(
        body,
        serde_json::json!({
            "to": "ada@acme.test",
            "subject": "Leave approved",
            "body": "Your leave was approved.",
        })
    );
}

#[tokio::test]
async fn http_transport_omits_authorization_without_a_key() {
    let (url, captured) = stub_server().await;
    let transport = HttpEmailTransport::new(url, None);

    transport
        .send("ada@acme.test", "Subject", "Body")
        .await
        .unwrap();

    let captured = captured.0.lock().unwrap();
    assert!(!captured[0].0.contains_key("authorization"));
}

#[tokio::test]
async fn missing_configuration_is_reported_not_faked() {
    let transport = DisabledEmailTransport::default();
    let error = transport
        .send("ada@acme.test", "Subject", "Body")
        .await
        .unwrap_err();
    assert_eq!(error, "email provider is not configured");
}
