use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::extract::{Path, State};
use axum::http::{HeaderMap, Request, StatusCode};
use axum::response::IntoResponse;
use axum::routing::put;
use hrms_security::{JwtConfig, issue};
use hrms_work_management::modules::document_store::{
    DocumentStorage, MalwareScanner, MalwareScanning, S3Config, ScanFuture, ScanOutcome,
};
use serde_json::Value;
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

#[derive(Clone, Default)]
struct MockStore {
    #[allow(clippy::type_complexity)]
    objects: Arc<Mutex<std::collections::HashMap<String, (Vec<u8>, String)>>>,
}

async fn put_object(
    Path(key): Path<String>,
    State(store): State<MockStore>,
    headers: HeaderMap,
    body: axum::body::Bytes,
) -> impl IntoResponse {
    let ct = headers
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();
    store
        .objects
        .lock()
        .unwrap()
        .insert(key, (body.to_vec(), ct));
    StatusCode::OK
}

async fn head_object(Path(key): Path<String>, State(store): State<MockStore>) -> impl IntoResponse {
    let guard = store.objects.lock().unwrap();
    if let Some((bytes, ct)) = guard.get(&key) {
        let mut headers = HeaderMap::new();
        headers.insert("content-length", bytes.len().to_string().parse().unwrap());
        headers.insert("content-type", ct.parse().unwrap());
        (StatusCode::OK, headers).into_response()
    } else {
        StatusCode::NOT_FOUND.into_response()
    }
}

async fn get_object(Path(key): Path<String>, State(store): State<MockStore>) -> impl IntoResponse {
    let guard = store.objects.lock().unwrap();
    if let Some((bytes, ct)) = guard.get(&key) {
        let mut headers = HeaderMap::new();
        headers.insert("content-type", ct.parse().unwrap());
        (StatusCode::OK, headers, bytes.clone()).into_response()
    } else {
        StatusCode::NOT_FOUND.into_response()
    }
}

async fn start_mock_s3() -> (String, MockStore) {
    let store = MockStore::default();
    let mock = Router::new()
        .route(
            "/hrms-documents/{*key}",
            put(put_object).head(head_object).get(get_object),
        )
        .with_state(store.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, mock).await.unwrap();
    });
    (format!("http://{addr}"), store)
}

struct MarkerScanner;
impl MalwareScanner for MarkerScanner {
    fn name(&self) -> &'static str {
        "marker"
    }
    fn inspects_content(&self) -> bool {
        true
    }
    fn scan<'a>(&'a self, content: &'a [u8]) -> ScanFuture<'a> {
        Box::pin(async move {
            if content.windows(5).any(|w| w == b"EICAR") {
                Ok(ScanOutcome::Infected {
                    signature: "Test.Eicar.Marker".into(),
                })
            } else {
                Ok(ScanOutcome::Clean)
            }
        })
    }
}

struct Noop;
impl MalwareScanner for Noop {
    fn name(&self) -> &'static str {
        "noop"
    }
    fn inspects_content(&self) -> bool {
        false
    }
    fn scan<'a>(&'a self, _content: &'a [u8]) -> ScanFuture<'a> {
        Box::pin(async move { Ok(ScanOutcome::NotScanned) })
    }
}

fn jwt_config() -> JwtConfig {
    JwtConfig {
        secret: "integration-test-secret-at-least-32b".into(),
        issuer: "hrms-test".into(),
    }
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

async fn create_document(app: &Router, token: &str, name: &str) -> String {
    use base64::Engine as _;
    let (status, doc) = send(
        app,
        "POST",
        "/api/v1/documents",
        token,
        Some(serde_json::json!({
            "name": name, "category": "policy", "mime_type": "text/plain",
            "content_base64": base64::engine::general_purpose::STANDARD.encode("hello"),
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{doc}");
    doc["data"]["id"].as_str().unwrap().to_string()
}

fn s3_storage(endpoint: &str) -> DocumentStorage {
    DocumentStorage::s3(S3Config::new(
        endpoint,
        "hrms-documents",
        "test-access-key",
        "test-secret-key",
        "us-east-1",
    ))
    .unwrap()
}

fn build_app(db: PgPool, storage: DocumentStorage, scanner: MalwareScanning) -> Router {
    hrms_work_management::modules::documents::routes_with_scanner(
        db,
        jwt_config(),
        storage,
        scanner,
    )
}

fn pdf_bytes() -> Vec<u8> {
    b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n".to_vec()
}

#[sqlx::test(migrations = "../../migrations")]
async fn upload_intent_authz_and_tenant_scoping(db: PgPool) {
    let (endpoint, _store) = start_mock_s3().await;
    let tenant = seed_tenant(&db, "wm-up-a").await;
    let outsider = seed_tenant(&db, "wm-up-b").await;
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
    let app = build_app(
        db.clone(),
        s3_storage(&endpoint),
        MalwareScanning::new(MarkerScanner),
    );
    let doc_id = create_document(&app, &hr, "Policy").await;

    // unauthorized upload intent (no permission)
    let (status, body) = send(
        &app,
        "POST",
        &format!("/api/v1/documents/{doc_id}/upload-intents"),
        &viewer,
        Some(serde_json::json!({
            "expected_size_bytes": 10, "content_type": "application/pdf", "idempotency_key": "k1"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");

    // cross-tenant upload / tenant mismatch (outsider cannot create intent for tenant A doc)
    let (status, body) = send(
        &app,
        "POST",
        &format!("/api/v1/documents/{doc_id}/upload-intents"),
        &outsider_admin,
        Some(serde_json::json!({
            "expected_size_bytes": 10, "content_type": "application/pdf", "idempotency_key": "k2"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");

    // create valid intent
    let (status, body) = send(
        &app,
        "POST",
        &format!("/api/v1/documents/{doc_id}/upload-intents"),
        &hr,
        Some(serde_json::json!({
            "expected_size_bytes": 10, "content_type": "application/pdf", "idempotency_key": "k3"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let intent_id = body["data"]["intent"]["id"].as_str().unwrap().to_string();
    assert!(
        body["data"]["upload"]["url"]
            .as_str()
            .unwrap()
            .contains("/hrms-documents/")
    );

    // unauthorized download (no perms) - existing endpoint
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

    // tenant mismatch on complete
    let (status, body) = send(
        &app,
        "POST",
        &format!("/api/v1/documents/{doc_id}/upload-intents/{intent_id}/complete"),
        &outsider_admin,
        Some(serde_json::json!({"idempotency_key":"k3"})),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
}

#[sqlx::test(migrations = "../../migrations")]
async fn upload_intent_validation_and_scan_gate(db: PgPool) {
    let (endpoint, store) = start_mock_s3().await;
    let tenant = seed_tenant(&db, "wm-up-c").await;
    let hr = token(
        tenant,
        &["hr_manager"],
        &["documents.view", "documents.manage"],
    );
    let app = build_app(
        db.clone(),
        s3_storage(&endpoint),
        MalwareScanning::new(MarkerScanner),
    );
    let doc_id = create_document(&app, &hr, "Policy").await;

    // missing object
    let (status, intent) = send(
        &app,
        "POST",
        &format!("/api/v1/documents/{doc_id}/upload-intents"),
        &hr,
        Some(serde_json::json!({
            "expected_size_bytes": 5, "content_type": "text/plain", "idempotency_key": "miss1"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{intent}");
    let intent_id = intent["data"]["intent"]["id"].as_str().unwrap();
    let (status, body) = send(
        &app,
        "POST",
        &format!("/api/v1/documents/{doc_id}/upload-intents/{intent_id}/complete"),
        &hr,
        Some(serde_json::json!({"idempotency_key":"miss1"})),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");

    // wrong size
    let (status, intent) = send(
        &app,
        "POST",
        &format!("/api/v1/documents/{doc_id}/upload-intents"),
        &hr,
        Some(serde_json::json!({
            "expected_size_bytes": 5, "content_type": "application/pdf", "idempotency_key": "size1"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{intent}");
    let intent_id = intent["data"]["intent"]["id"].as_str().unwrap().to_string();
    let object_key = intent["data"]["intent"]["object_key"]
        .as_str()
        .unwrap()
        .to_string();
    store.objects.lock().unwrap().insert(
        object_key.clone(),
        (b"%PDF-1.4 too long".to_vec(), "application/pdf".into()),
    );
    let (status, body) = send(
        &app,
        "POST",
        &format!("/api/v1/documents/{doc_id}/upload-intents/{intent_id}/complete"),
        &hr,
        Some(serde_json::json!({"idempotency_key":"size1"})),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");

    // wrong content type
    let (status, intent) = send(
        &app,
        "POST",
        &format!("/api/v1/documents/{doc_id}/upload-intents"),
        &hr,
        Some(serde_json::json!({
            "expected_size_bytes": 15, "content_type": "text/plain", "idempotency_key": "ct1"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{intent}");
    let intent_id = intent["data"]["intent"]["id"].as_str().unwrap().to_string();
    let object_key = intent["data"]["intent"]["object_key"]
        .as_str()
        .unwrap()
        .to_string();
    let bytes = b"%PDF-1.4\n%%EOF\n".to_vec();
    store.objects.lock().unwrap().insert(
        object_key.clone(),
        (bytes.clone(), "application/pdf".into()),
    );
    let (status, body) = send(
        &app,
        "POST",
        &format!("/api/v1/documents/{doc_id}/upload-intents/{intent_id}/complete"),
        &hr,
        Some(serde_json::json!({"idempotency_key":"ct1"})),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");

    // wrong object key (tamper stored intent key) - should fail
    let (status, intent) = send(
        &app,
        "POST",
        &format!("/api/v1/documents/{doc_id}/upload-intents"),
        &hr,
        Some(serde_json::json!({
            "expected_size_bytes": 15, "content_type": "application/pdf", "idempotency_key": "key1"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{intent}");
    let intent_id = intent["data"]["intent"]["id"].as_str().unwrap().to_string();
    let real_key = intent["data"]["intent"]["object_key"]
        .as_str()
        .unwrap()
        .to_string();
    store
        .objects
        .lock()
        .unwrap()
        .insert(real_key, (pdf_bytes(), "application/pdf".into()));
    sqlx::query("UPDATE org.document_upload_intents SET object_key='tenant/wrong/key' WHERE id=$1")
        .bind(Uuid::parse_str(&intent_id).unwrap())
        .execute(&db)
        .await
        .unwrap();
    let (status, body) = send(
        &app,
        "POST",
        &format!("/api/v1/documents/{doc_id}/upload-intents/{intent_id}/complete"),
        &hr,
        Some(serde_json::json!({"idempotency_key":"key1"})),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");

    // rejected scan
    let (status, intent) = send(
        &app,
        "POST",
        &format!("/api/v1/documents/{doc_id}/upload-intents"),
        &hr,
        Some(serde_json::json!({
            "expected_size_bytes": 20, "content_type": "text/plain", "idempotency_key": "bad1"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{intent}");
    let intent_id = intent["data"]["intent"]["id"].as_str().unwrap().to_string();
    let object_key = intent["data"]["intent"]["object_key"]
        .as_str()
        .unwrap()
        .to_string();
    let bad = b"hello EICAR world!!!".to_vec();
    store
        .objects
        .lock()
        .unwrap()
        .insert(object_key, (bad.clone(), "text/plain".into()));
    let (status, body) = send(
        &app,
        "POST",
        &format!("/api/v1/documents/{doc_id}/upload-intents/{intent_id}/complete"),
        &hr,
        Some(serde_json::json!({"idempotency_key":"bad1"})),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert_eq!(body["error"]["code"], "DOCUMENT_INFECTED");
}

#[sqlx::test(migrations = "../../migrations")]
async fn upload_intent_clean_duplicate_concurrent_and_download_gate(db: PgPool) {
    let (endpoint, store) = start_mock_s3().await;
    let tenant = seed_tenant(&db, "wm-up-d").await;
    let hr = token(
        tenant,
        &["hr_manager"],
        &["documents.view", "documents.manage"],
    );
    let app = build_app(
        db.clone(),
        s3_storage(&endpoint),
        MalwareScanning::new(MarkerScanner),
    );
    let doc_id = create_document(&app, &hr, "Policy").await;

    // upload not completed: no version 2 exists yet
    let (status, body) = send(
        &app,
        "GET",
        &format!("/api/v1/documents/{doc_id}/versions/2/content"),
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");

    let (status, intent) = send(&app, "POST", &format!("/api/v1/documents/{doc_id}/upload-intents"), &hr, Some(serde_json::json!({
        "expected_size_bytes": 15, "content_type": "application/pdf", "idempotency_key": "clean1", "expected_sha256": ""
    }))).await;
    assert_eq!(status, StatusCode::CREATED, "{intent}");
    let intent_id = intent["data"]["intent"]["id"].as_str().unwrap().to_string();
    let object_key = intent["data"]["intent"]["object_key"]
        .as_str()
        .unwrap()
        .to_string();
    store
        .objects
        .lock()
        .unwrap()
        .insert(object_key, (pdf_bytes(), "application/pdf".into()));

    // clean scan / complete
    let (status, body) = send(
        &app,
        "POST",
        &format!("/api/v1/documents/{doc_id}/upload-intents/{intent_id}/complete"),
        &hr,
        Some(serde_json::json!({"idempotency_key":"clean1"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["status"], "clean");
    assert_eq!(body["data"]["scan_status"], "clean");
    assert!(body["data"]["completed_version_id"].is_string());

    // duplicate completion (idempotent)
    let (status, body2) = send(
        &app,
        "POST",
        &format!("/api/v1/documents/{doc_id}/upload-intents/{intent_id}/complete"),
        &hr,
        Some(serde_json::json!({"idempotency_key":"clean1"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body2}");
    assert_eq!(
        body2["data"]["completed_version_id"],
        body["data"]["completed_version_id"]
    );

    // version exists and is downloadable
    let (status, content) = send(
        &app,
        "GET",
        &format!("/api/v1/documents/{doc_id}/versions/2/content"),
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{content}");

    // concurrent completion: new intent
    let (status, intent) = send(&app, "POST", &format!("/api/v1/documents/{doc_id}/upload-intents"), &hr, Some(serde_json::json!({
        "expected_size_bytes": 15, "content_type": "application/pdf", "idempotency_key": "clean2"
    }))).await;
    assert_eq!(status, StatusCode::CREATED, "{intent}");
    let intent_id2 = intent["data"]["intent"]["id"].as_str().unwrap().to_string();
    let object_key2 = intent["data"]["intent"]["object_key"]
        .as_str()
        .unwrap()
        .to_string();
    store
        .objects
        .lock()
        .unwrap()
        .insert(object_key2, (pdf_bytes(), "application/pdf".into()));
    let a = {
        let app = app.clone();
        let hr = hr.clone();
        let doc_id = doc_id.clone();
        let intent_id2 = intent_id2.clone();
        tokio::spawn(async move {
            send(
                &app,
                "POST",
                &format!("/api/v1/documents/{doc_id}/upload-intents/{intent_id2}/complete"),
                &hr,
                Some(serde_json::json!({"idempotency_key":"clean2"})),
            )
            .await
        })
    };
    let b = {
        let app = app.clone();
        let hr = hr.clone();
        let doc_id = doc_id.clone();
        let intent_id2 = intent_id2.clone();
        tokio::spawn(async move {
            send(
                &app,
                "POST",
                &format!("/api/v1/documents/{doc_id}/upload-intents/{intent_id2}/complete"),
                &hr,
                Some(serde_json::json!({"idempotency_key":"clean2"})),
            )
            .await
        })
    };
    let (r1, r2) = tokio::join!(a, b);
    let (s1, b1) = r1.unwrap();
    let (s2, b2) = r2.unwrap();
    assert!(
        s1 == StatusCode::OK || s2 == StatusCode::OK,
        "one must succeed: {s1} {b1} {s2} {b2}"
    );
    // only one version 3 created
    let count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM org.document_versions WHERE document_id=$1::uuid AND version=3",
    )
    .bind(&doc_id)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(
        count, 1,
        "concurrent completion must create exactly one version"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn upload_intent_quota_expiry_and_scan_states(db: PgPool) {
    let (endpoint, store) = start_mock_s3().await;
    let tenant = seed_tenant(&db, "wm-up-e").await;
    // small quota
    sqlx::query("INSERT INTO org.tenant_settings (tenant_id, key, value) VALUES ($1,'storage.document_quota_bytes','100') ON CONFLICT (tenant_id,key) DO UPDATE SET value=EXCLUDED.value")
        .bind(tenant).execute(&db).await.unwrap();
    let hr = token(
        tenant,
        &["hr_manager"],
        &["documents.view", "documents.manage"],
    );
    let app = build_app(
        db.clone(),
        s3_storage(&endpoint),
        MalwareScanning::new(MarkerScanner),
    );
    let doc_id = create_document(&app, &hr, "Policy").await;

    // quota exhaustion (intent reserves)
    let (status, body) = send(
        &app,
        "POST",
        &format!("/api/v1/documents/{doc_id}/upload-intents"),
        &hr,
        Some(serde_json::json!({
            "expected_size_bytes": 200, "content_type": "application/pdf", "idempotency_key": "q1"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE, "{body}");
    assert_eq!(body["error"]["code"], "DOCUMENT_QUOTA_EXCEEDED");

    // quota rollback on failed completion (wrong size causes failure -> reservation released)
    let (status, intent) = send(
        &app,
        "POST",
        &format!("/api/v1/documents/{doc_id}/upload-intents"),
        &hr,
        Some(serde_json::json!({
            "expected_size_bytes": 15, "content_type": "application/pdf", "idempotency_key": "q2"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{intent}");
    let intent_id = intent["data"]["intent"]["id"].as_str().unwrap().to_string();
    let object_key = intent["data"]["intent"]["object_key"]
        .as_str()
        .unwrap()
        .to_string();
    store.objects.lock().unwrap().insert(
        object_key,
        (
            b"%PDF-1.4 bigger than 15".to_vec(),
            "application/pdf".into(),
        ),
    );
    let (status, _body) = send(
        &app,
        "POST",
        &format!("/api/v1/documents/{doc_id}/upload-intents/{intent_id}/complete"),
        &hr,
        Some(serde_json::json!({"idempotency_key":"q2"})),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    // reservation should be released, so another intent of same size is allowed
    let (status, body) = send(
        &app,
        "POST",
        &format!("/api/v1/documents/{doc_id}/upload-intents"),
        &hr,
        Some(serde_json::json!({
            "expected_size_bytes": 15, "content_type": "application/pdf", "idempotency_key": "q3"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");

    // expired upload
    let intent_id3 = body["data"]["intent"]["id"].as_str().unwrap().to_string();
    sqlx::query(
        "UPDATE org.document_upload_intents SET expires_at = now() - interval '1 hour' WHERE id=$1",
    )
    .bind(Uuid::parse_str(&intent_id3).unwrap())
    .execute(&db)
    .await
    .unwrap();
    let object_key3 = body["data"]["intent"]["object_key"]
        .as_str()
        .unwrap()
        .to_string();
    store
        .objects
        .lock()
        .unwrap()
        .insert(object_key3, (pdf_bytes(), "application/pdf".into()));
    let (status, body) = send(
        &app,
        "POST",
        &format!("/api/v1/documents/{doc_id}/upload-intents/{intent_id3}/complete"),
        &hr,
        Some(serde_json::json!({"idempotency_key":"q3"})),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");

    // missing scan record (no version 2 row) => 404/not found for content
    let tenant2 = seed_tenant(&db, "wm-up-e2").await;
    let hr2 = token(
        tenant2,
        &["hr_manager"],
        &["documents.view", "documents.manage"],
    );
    let app2 = build_app(
        db.clone(),
        s3_storage(&endpoint),
        MalwareScanning::new(MarkerScanner),
    );
    let doc2 = create_document(&app2, &hr2, "ScanGate").await;
    let (status, _) = send(
        &app2,
        "GET",
        &format!("/api/v1/documents/{doc2}/versions/2/content"),
        &hr2,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // pending scan: version exists but scan pending => conflict (fail closed)
    sqlx::query("INSERT INTO org.document_versions (tenant_id, document_id, version, content, size_bytes, change_note, created_by_user_id, scan_status) VALUES ($1,$2::uuid,2,'x'::bytea,1,'', $3, 'pending')")
        .bind(tenant2).bind(&doc2).bind(Uuid::new_v4()).execute(&db).await.unwrap();
    let (status, body) = send(
        &app2,
        "GET",
        &format!("/api/v1/documents/{doc2}/versions/2/content"),
        &hr2,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
}

#[sqlx::test(migrations = "../../migrations")]
async fn no_scanner_configured_fails_closed(db: PgPool) {
    let (endpoint, _store) = start_mock_s3().await;
    let tenant = seed_tenant(&db, "wm-up-f").await;
    let hr = token(
        tenant,
        &["hr_manager"],
        &["documents.view", "documents.manage"],
    );
    let app = build_app(
        db.clone(),
        s3_storage(&endpoint),
        MalwareScanning::new(Noop),
    );
    let doc_id = create_document(&app, &hr, "Policy").await;
    let (status, body) = send(
        &app,
        "POST",
        &format!("/api/v1/documents/{doc_id}/upload-intents"),
        &hr,
        Some(serde_json::json!({
            "expected_size_bytes": 15, "content_type": "application/pdf", "idempotency_key": "noop1"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{body}");
    assert_eq!(body["error"]["code"], "SCAN_UNAVAILABLE");
}

#[sqlx::test(migrations = "../../migrations")]
async fn existing_document_workflow_regression(db: PgPool) {
    use base64::Engine as _;
    let tenant = seed_tenant(&db, "wm-up-reg").await;
    let hr = token(
        tenant,
        &["hr_manager"],
        &["documents.view", "documents.manage"],
    );
    let app = hrms_work_management::modules::documents::routes(
        db.clone(),
        jwt_config(),
        DocumentStorage::postgres(),
    );
    let (status, doc) = send(&app, "POST", "/api/v1/documents", &hr, Some(serde_json::json!({
        "name":"Reg","category":"policy","mime_type":"text/plain","content_base64": base64::engine::general_purpose::STANDARD.encode("hello")
    }))).await;
    assert_eq!(status, StatusCode::CREATED, "{doc}");
    let doc_id = doc["data"]["id"].as_str().unwrap();
    let (status, list) = send(&app, "GET", "/api/v1/documents", &hr, None).await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        list["data"]
            .as_array()
            .unwrap()
            .iter()
            .any(|d| d["id"] == doc_id)
    );
    let (status, dl) = send(
        &app,
        "GET",
        &format!("/api/v1/documents/{doc_id}/versions/1/content"),
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{dl}");
}
