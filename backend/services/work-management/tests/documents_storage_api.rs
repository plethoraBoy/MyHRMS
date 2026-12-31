//! Document storage abstraction through the API: the default Postgres store
//! keeps the bytea behaviour unchanged and has no external URLs, the
//! presigned URL endpoints are permission-checked and tenant-scoped, and an
//! S3-configured store returns signed PUT/GET URLs with tenant-prefixed keys.

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode};
use hrms_security::{JwtConfig, issue};
use hrms_work_management::modules::document_store::{DocumentStorage, S3Config};
use serde_json::Value;
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

fn jwt_config() -> JwtConfig {
    JwtConfig {
        secret: "integration-test-secret-at-least-32b".into(),
        issuer: "hrms-test".into(),
    }
}

fn app(db: PgPool, storage: DocumentStorage) -> Router {
    hrms_work_management::modules::documents::routes(db, jwt_config(), storage)
}

async fn seed_tenant(db: &PgPool, slug: &str) -> Uuid {
    sqlx::query_scalar("INSERT INTO org.tenants (name, slug) VALUES ($1, $1) RETURNING id")
        .bind(slug)
        .fetch_one(db)
        .await
        .unwrap()
}

fn token(tenant: Uuid, roles: &[&str], perms: &[&str]) -> String {
    issue(
        &jwt_config(),
        Uuid::new_v4(),
        tenant,
        roles.iter().map(|r| r.to_string()).collect(),
        perms.iter().map(|p| p.to_string()).collect(),
        0,
        900,
    )
    .unwrap()
}

async fn send(
    app: &Router,
    method: &str,
    uri: &str,
    token: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(uri)
        .header("content-type", "application/json")
        .header("authorization", format!("Bearer {token}"))
        .body(
            body.map(|b| Body::from(b.to_string()))
                .unwrap_or_else(Body::empty),
        )
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

async fn create_document(app: &Router, token: &str, name: &str, category: &str) -> String {
    use base64::Engine as _;
    let (status, doc) = send(
        app,
        "POST",
        "/api/v1/documents",
        token,
        Some(serde_json::json!({
            "name": name,
            "category": category,
            "mime_type": "text/plain",
            "content_base64": base64::engine::general_purpose::STANDARD.encode("hello"),
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{doc}");
    doc["data"]["id"].as_str().unwrap().to_string()
}

#[sqlx::test(migrations = "../../migrations")]
async fn postgres_store_keeps_bytea_documents_and_refuses_external_urls(db: PgPool) {
    let tenant = seed_tenant(&db, "bytea-co").await;
    let hr = token(
        tenant,
        &["hr_manager"],
        &["documents.view", "documents.manage"],
    );
    let app = app(db.clone(), DocumentStorage::postgres());
    let doc_id = create_document(&app, &hr, "Contract", "general").await;

    // The existing bytea download path still serves the content.
    let (status, downloaded) = send(
        &app,
        "GET",
        &format!("/api/v1/documents/{doc_id}/versions/1/content"),
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{downloaded}");
    assert_eq!(downloaded["data"]["content_base64"], "aGVsbG8=");

    // No external URL exists for database-backed storage: documented 409.
    let (status, body) = send(
        &app,
        "POST",
        &format!("/api/v1/documents/{doc_id}/upload-url"),
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"]["code"], "CONFLICT");

    let (status, body) = send(
        &app,
        "GET",
        &format!("/api/v1/documents/{doc_id}/download-url"),
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"]["code"], "CONFLICT");
}

#[sqlx::test(migrations = "../../migrations")]
async fn presigned_url_endpoints_are_authorized_and_tenant_scoped(db: PgPool) {
    let tenant = seed_tenant(&db, "urls-co").await;
    let outsider = seed_tenant(&db, "urls-other-co").await;
    let hr = token(
        tenant,
        &["hr_manager"],
        &["documents.view", "documents.manage"],
    );
    let viewer = token(tenant, &["employee"], &["documents.view"]);
    let outsider_admin = token(
        outsider,
        &["tenant_admin"],
        &["documents.view", "documents.manage"],
    );
    let app = app(db.clone(), DocumentStorage::postgres());
    let doc_id = create_document(&app, &hr, "Policy", "policy").await;
    let private_doc_id = create_document(&app, &hr, "Private note", "general").await;

    // Upload URLs need documents.manage; download URLs need documents.view.
    let (status, _) = send(
        &app,
        "POST",
        &format!("/api/v1/documents/{doc_id}/upload-url"),
        &viewer,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let no_perms = token(tenant, &["employee"], &[]);
    let (status, _) = send(
        &app,
        "GET",
        &format!("/api/v1/documents/{doc_id}/download-url"),
        &no_perms,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // An authorized viewer reaches the storage decision (409 on Postgres).
    let (status, _) = send(
        &app,
        "GET",
        &format!("/api/v1/documents/{doc_id}/download-url"),
        &viewer,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // The existing document scoping still applies: a general document is only
    // visible to its owner or documents.manage holders.
    let (status, _) = send(
        &app,
        "GET",
        &format!("/api/v1/documents/{private_doc_id}/download-url"),
        &viewer,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Another tenant's admin never sees the document, even with both perms.
    let (status, _) = send(
        &app,
        "GET",
        &format!("/api/v1/documents/{doc_id}/download-url"),
        &outsider_admin,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = send(
        &app,
        "POST",
        &format!("/api/v1/documents/{doc_id}/upload-url"),
        &outsider_admin,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[sqlx::test(migrations = "../../migrations")]
async fn s3_store_returns_signed_urls_with_tenant_prefixed_keys(db: PgPool) {
    let tenant = seed_tenant(&db, "s3-co").await;
    let hr = token(
        tenant,
        &["hr_manager"],
        &["documents.view", "documents.manage"],
    );
    let viewer = token(tenant, &["employee"], &["documents.view"]);
    let storage = DocumentStorage::s3(S3Config::new(
        "http://localhost:9000",
        "hrms-documents",
        "test-access-key",
        "test-secret-key",
        "us-east-1",
    ))
    .unwrap();
    let app = app(db.clone(), storage);
    let doc_id = create_document(&app, &hr, "Handbook", "policy").await;

    let prefix = format!("http://localhost:9000/hrms-documents/tenant/{tenant}/documents/{doc_id}");
    let (status, upload) = send(
        &app,
        "POST",
        &format!("/api/v1/documents/{doc_id}/upload-url"),
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{upload}");
    assert_eq!(upload["data"]["method"], "PUT");
    assert_eq!(upload["data"]["storage"], "s3");
    assert_eq!(upload["data"]["expires_in_seconds"], 900);
    let upload_url = upload["data"]["url"].as_str().unwrap();
    assert!(
        upload_url.starts_with(&format!("{prefix}/v2?")),
        "{upload_url}"
    );
    assert!(upload_url.contains("X-Amz-Algorithm=AWS4-HMAC-SHA256"));
    assert!(upload_url.contains("X-Amz-Signature="));

    let (status, download) = send(
        &app,
        "GET",
        &format!("/api/v1/documents/{doc_id}/download-url"),
        &viewer,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{download}");
    assert_eq!(download["data"]["method"], "GET");
    let download_url = download["data"]["url"].as_str().unwrap();
    assert!(
        download_url.starts_with(&format!("{prefix}/v1?")),
        "{download_url}"
    );
    assert!(download_url.contains("X-Amz-Signature="));
    assert_ne!(
        upload_url, download_url,
        "the method and version are part of the signature"
    );
}
