//! Document security and quotas through the API: malware scanning runs
//! before storage (infected content is rejected and never written), the
//! per-tenant storage quota rejects oversized uploads with 413, the usage
//! endpoint reports used/limit/percent, and tenants never see each other's
//! bytes or limits.

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode};
use hrms_security::{JwtConfig, issue};
use hrms_work_management::modules::document_store::{
    DocumentStorage, MalwareScanner, MalwareScanning, ScanFuture, ScanOutcome,
};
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

fn app(db: PgPool) -> Router {
    hrms_work_management::modules::documents::routes(db, jwt_config(), DocumentStorage::postgres())
}

fn app_with_scanner(db: PgPool, scanner: MalwareScanning) -> Router {
    hrms_work_management::modules::documents::routes_with_scanner(
        db,
        jwt_config(),
        DocumentStorage::postgres(),
        scanner,
    )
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

fn encoded(content: &[u8]) -> String {
    use base64::Engine as _;
    base64::engine::general_purpose::STANDARD.encode(content)
}

fn upload(name: &str, content: &[u8]) -> Value {
    serde_json::json!({
        "name": name,
        "category": "general",
        "mime_type": "text/plain",
        "content_base64": encoded(content),
    })
}

async fn tenant_setting(db: &PgPool, tenant: Uuid, value: &str) {
    sqlx::query(
        "INSERT INTO org.tenant_settings (tenant_id, key, value) \
         VALUES ($1, 'storage.document_quota_bytes', $2) \
         ON CONFLICT (tenant_id, key) DO UPDATE SET value = EXCLUDED.value",
    )
    .bind(tenant)
    .bind(value)
    .execute(db)
    .await
    .unwrap();
}

async fn set_platform_quota(db: &PgPool, value: &str) {
    let updated = sqlx::query("UPDATE shared.platform_settings SET value = $1 WHERE key = $2")
        .bind(value)
        .bind("storage.document_quota_bytes")
        .execute(db)
        .await
        .unwrap()
        .rows_affected();
    assert_eq!(updated, 1, "the migration seeds the platform quota setting");
}

#[sqlx::test(migrations = "../../migrations")]
async fn quota_rejects_upload_and_usage_reports_used_and_limit(db: PgPool) {
    let tenant = seed_tenant(&db, "quota-co").await;
    tenant_setting(&db, tenant, "16").await;
    let hr = token(
        tenant,
        &["hr_manager"],
        &["documents.view", "documents.manage"],
    );

    let (status, body) = send(
        &app(db.clone()),
        "POST",
        "/api/v1/documents",
        &hr,
        Some(upload("first", b"hello")),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");

    let (status, usage) = send(
        &app(db.clone()),
        "GET",
        "/api/v1/documents/usage",
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{usage}");
    assert_eq!(usage["data"]["used_bytes"], 5);
    assert_eq!(usage["data"]["limit_bytes"], 16);
    assert_eq!(usage["data"]["percent"], 31.25);

    // 5 + 12 > 16: rejected with the numbers that explain why.
    let (status, rejected) = send(
        &app(db.clone()),
        "POST",
        "/api/v1/documents",
        &hr,
        Some(upload("second", b"123456789012")),
    )
    .await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE, "{rejected}");
    assert_eq!(rejected["error"]["code"], "DOCUMENT_QUOTA_EXCEEDED");
    assert_eq!(rejected["error"]["used_bytes"], 5);
    assert_eq!(rejected["error"]["limit_bytes"], 16);

    let documents: i64 =
        sqlx::query_scalar("SELECT count(*) FROM org.documents WHERE tenant_id = $1")
            .bind(tenant)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(documents, 1, "a rejected upload is never stored");

    // New versions count against the same quota as new documents.
    let doc_id: Uuid = sqlx::query_scalar("SELECT id FROM org.documents WHERE tenant_id = $1")
        .bind(tenant)
        .fetch_one(&db)
        .await
        .unwrap();
    let (status, rejected) = send(
        &app(db.clone()),
        "POST",
        &format!("/api/v1/documents/{doc_id}/versions"),
        &hr,
        Some(serde_json::json!({ "content_base64": encoded(b"123456789012") })),
    )
    .await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE, "{rejected}");
    assert_eq!(rejected["error"]["code"], "DOCUMENT_QUOTA_EXCEEDED");
    let versions: i64 =
        sqlx::query_scalar("SELECT count(*) FROM org.document_versions WHERE tenant_id = $1")
            .bind(tenant)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(versions, 1);

    // Exactly filling the quota is allowed; one more byte is not.
    let (status, _) = send(
        &app(db.clone()),
        "POST",
        &format!("/api/v1/documents/{doc_id}/versions"),
        &hr,
        Some(serde_json::json!({ "content_base64": encoded(b"12345678901") })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let (_, usage) = send(
        &app(db.clone()),
        "GET",
        "/api/v1/documents/usage",
        &hr,
        None,
    )
    .await;
    assert_eq!(usage["data"]["used_bytes"], 16);
    assert_eq!(usage["data"]["percent"], 100.0);
    let (status, _) = send(
        &app(db.clone()),
        "POST",
        &format!("/api/v1/documents/{doc_id}/versions"),
        &hr,
        Some(serde_json::json!({ "content_base64": encoded(b"x") })),
    )
    .await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);

    // The default scanner is honest: stored versions say "unscanned".
    let scan_status: String = sqlx::query_scalar(
        "SELECT scan_status FROM org.document_versions WHERE tenant_id = $1 ORDER BY version LIMIT 1",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(scan_status, "unscanned");
}

#[sqlx::test(migrations = "../../migrations")]
async fn platform_default_applies_and_tenant_override_is_isolated(db: PgPool) {
    let tenant = seed_tenant(&db, "quota-platform").await;
    let other = seed_tenant(&db, "quota-other").await;
    set_platform_quota(&db, "8").await;
    let hr = token(
        tenant,
        &["hr_manager"],
        &["documents.view", "documents.manage"],
    );
    let other_hr = token(
        other,
        &["hr_manager"],
        &["documents.view", "documents.manage"],
    );

    // 9 bytes exceed the platform default of 8 when the tenant has no override.
    let (status, rejected) = send(
        &app(db.clone()),
        "POST",
        "/api/v1/documents",
        &hr,
        Some(upload("nine", b"123456789")),
    )
    .await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE, "{rejected}");
    assert_eq!(rejected["error"]["limit_bytes"], 8);

    // A tenant override raises the limit for that tenant only.
    tenant_setting(&db, tenant, "100").await;
    let (status, body) = send(
        &app(db.clone()),
        "POST",
        "/api/v1/documents",
        &hr,
        Some(upload("nine", b"123456789")),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");

    let (_, usage) = send(
        &app(db.clone()),
        "GET",
        "/api/v1/documents/usage",
        &hr,
        None,
    )
    .await;
    assert_eq!(usage["data"]["used_bytes"], 9);
    assert_eq!(usage["data"]["limit_bytes"], 100);

    // Another tenant neither sees those bytes nor inherits the override.
    let (_, other_usage) = send(
        &app(db.clone()),
        "GET",
        "/api/v1/documents/usage",
        &other_hr,
        None,
    )
    .await;
    assert_eq!(other_usage["data"]["used_bytes"], 0);
    assert_eq!(other_usage["data"]["limit_bytes"], 8);
    assert_eq!(other_usage["data"]["percent"], 0.0);
}

/// Stub scanner: flags anything containing the marker, like ClamAV would for
/// a signature, and reports everything else clean.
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
            if content.windows(5).any(|window| window == b"EICAR") {
                Ok(ScanOutcome::Infected {
                    signature: "Test.Eicar.Marker".into(),
                })
            } else {
                Ok(ScanOutcome::Clean)
            }
        })
    }
}

#[sqlx::test(migrations = "../../migrations")]
async fn scanner_rejects_infected_content_before_storage(db: PgPool) {
    let tenant = seed_tenant(&db, "scan-co").await;
    let hr = token(
        tenant,
        &["hr_manager"],
        &["documents.view", "documents.manage"],
    );
    let app = app_with_scanner(db.clone(), MalwareScanning::new(MarkerScanner));

    let (status, body) = send(
        &app,
        "POST",
        "/api/v1/documents",
        &hr,
        Some(upload("clean", b"innocent text")),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let doc_id = body["data"]["id"].as_str().unwrap().to_string();

    // A clean verdict is recorded on the version.
    let (status, versions) = send(
        &app,
        "GET",
        &format!("/api/v1/documents/{doc_id}/versions"),
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(versions["data"][0]["scan_status"], "clean");
    assert!(versions["data"][0]["scanned_at"].is_string());

    // Infected content is rejected with a clear 422 and nothing is stored.
    let (status, rejected) = send(
        &app,
        "POST",
        "/api/v1/documents",
        &hr,
        Some(upload("bad", b"X5O!P%@AP EICAR marker")),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{rejected}");
    assert_eq!(rejected["error"]["code"], "DOCUMENT_INFECTED");
    assert_eq!(rejected["error"]["signature"], "Test.Eicar.Marker");
    assert!(
        rejected["error"]["message"]
            .as_str()
            .unwrap()
            .contains("malware detected")
    );

    let documents: i64 =
        sqlx::query_scalar("SELECT count(*) FROM org.documents WHERE tenant_id = $1")
            .bind(tenant)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(documents, 1);

    // An infected version is rejected the same way.
    let (status, rejected) = send(
        &app,
        "POST",
        &format!("/api/v1/documents/{doc_id}/versions"),
        &hr,
        Some(serde_json::json!({ "content_base64": encoded(b"more EICAR") })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{rejected}");
    let versions: i64 =
        sqlx::query_scalar("SELECT count(*) FROM org.document_versions WHERE tenant_id = $1")
            .bind(tenant)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(versions, 1, "the infected version was never written");
    let stored: Vec<u8> =
        sqlx::query_scalar("SELECT content FROM org.document_versions WHERE tenant_id = $1")
            .bind(tenant)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(stored, b"innocent text");
}

#[sqlx::test(migrations = "../../migrations")]
async fn scanner_rejection_counts_nothing_against_the_quota(db: PgPool) {
    let tenant = seed_tenant(&db, "scan-quota").await;
    tenant_setting(&db, tenant, "10").await;
    let hr = token(
        tenant,
        &["hr_manager"],
        &["documents.view", "documents.manage"],
    );
    let app = app_with_scanner(db.clone(), MalwareScanning::new(MarkerScanner));

    let (status, _) = send(
        &app,
        "POST",
        "/api/v1/documents",
        &hr,
        Some(upload("bad", b"EICAR and then some")),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    let (_, usage) = send(&app, "GET", "/api/v1/documents/usage", &hr, None).await;
    assert_eq!(usage["data"]["used_bytes"], 0);
}

#[sqlx::test(migrations = "../../migrations")]
async fn version_that_is_not_clean_cannot_be_downloaded(db: PgPool) {
    let tenant = seed_tenant(&db, "scan-gate").await;
    let hr = token(
        tenant,
        &["hr_manager"],
        &["documents.view", "documents.manage"],
    );
    let app = app_with_scanner(db.clone(), MalwareScanning::new(MarkerScanner));

    let (status, body) = send(
        &app,
        "POST",
        "/api/v1/documents",
        &hr,
        Some(upload("clean", b"innocent text")),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let doc_id = body["data"]["id"].as_str().unwrap().to_string();

    let (status, _) = send(
        &app,
        "GET",
        &format!("/api/v1/documents/{doc_id}/versions/1/content"),
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // A version whose recorded scan status is not clean (here: flagged after
    // storage, as a rescan finding would) must stop downloading immediately.
    sqlx::query("UPDATE org.document_versions SET scan_status = 'infected' WHERE tenant_id = $1")
        .bind(tenant)
        .execute(&db)
        .await
        .unwrap();
    let (status, body) = send(
        &app,
        "GET",
        &format!("/api/v1/documents/{doc_id}/versions/1/content"),
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert!(
        body["error"]["message"]
            .as_str()
            .unwrap()
            .contains("scan status")
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn rescan_unseals_clean_versions_and_seals_infected_ones(db: PgPool) {
    let tenant = seed_tenant(&db, "rescan-co").await;
    let hr = token(
        tenant,
        &["hr_manager"],
        &["documents.view", "documents.manage"],
    );
    let viewer = token(tenant, &["employee"], &["documents.view"]);
    let app = app_with_scanner(db.clone(), MalwareScanning::new(MarkerScanner));

    let (status, body) = send(
        &app,
        "POST",
        "/api/v1/documents",
        &hr,
        Some(upload("clean", b"innocent text")),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let doc_id = body["data"]["id"].as_str().unwrap().to_string();
    let rescan_uri = format!("/api/v1/documents/{doc_id}/versions/1/rescan");

    // Simulate a legacy unscanned row, then rescan: clean verdict recorded.
    sqlx::query(
        "UPDATE org.document_versions SET scan_status = 'unscanned', scanned_at = NULL \
         WHERE tenant_id = $1",
    )
    .bind(tenant)
    .execute(&db)
    .await
    .unwrap();

    // Rescan requires documents.manage.
    let (status, _) = send(&app, "POST", &rescan_uri, &viewer, None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, rescanned) = send(&app, "POST", &rescan_uri, &hr, None).await;
    assert_eq!(status, StatusCode::OK, "{rescanned}");
    assert_eq!(rescanned["data"]["scan_status"], "clean");
    assert!(rescanned["data"]["scanned_at"].is_string());

    // Poison the stored bytes: rescan must record the infected verdict,
    // answer 422, and the version must stop downloading.
    sqlx::query(
        "UPDATE org.document_versions SET content = $2, scan_status = 'unscanned' \
         WHERE tenant_id = $1",
    )
    .bind(tenant)
    .bind(b"now carrying EICAR bytes".to_vec())
    .execute(&db)
    .await
    .unwrap();
    let (status, rejected) = send(&app, "POST", &rescan_uri, &hr, None).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{rejected}");
    assert_eq!(rejected["error"]["code"], "DOCUMENT_INFECTED");

    let status_row: String =
        sqlx::query_scalar("SELECT scan_status FROM org.document_versions WHERE tenant_id = $1")
            .bind(tenant)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(status_row, "infected");

    let (status, _) = send(
        &app,
        "GET",
        &format!("/api/v1/documents/{doc_id}/versions/1/content"),
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
}
