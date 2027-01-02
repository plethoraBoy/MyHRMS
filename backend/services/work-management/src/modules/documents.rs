use std::time::Duration;

use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use chrono::{DateTime, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, PageRequest, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::FromRow;
use uuid::Uuid;

use crate::modules::document_store::{
    DocumentStorage, MalwareScanning, PresignedUrl, ScanOutcome, is_production_env,
};

/// JSON bodies are capped at 2 MB service-wide; decoded content must fit
/// comfortably inside that (base64 inflates by ~4/3). Object storage with
/// presigned upload is the upgrade path when larger files are required.
const MAX_CONTENT_BYTES: usize = 1_400_000;
const MAX_TEXT_CHARS: usize = 200_000;
/// Lifetime of a presigned object URL: long enough for one transfer, short
/// enough that a leaked URL is not a lasting grant.
const SIGNED_URL_TTL_SECONDS: u64 = 900;

/// Setting key for the per-tenant document storage quota. The platform value
/// is the default, a tenant value in `org.tenant_settings` overrides it, and
/// 0 (or a negative value) means unlimited.
const DOCUMENT_QUOTA_SETTING: &str = "storage.document_quota_bytes";
/// Built-in fallback when neither the platform nor the tenant configures one.
const DEFAULT_DOCUMENT_QUOTA_BYTES: i64 = 1024 * 1024 * 1024;

#[derive(Debug, Serialize, FromRow)]
pub(super) struct DocumentRow {
    pub id: Uuid,
    pub name: String,
    pub category: String,
    pub mime_type: String,
    pub size_bytes: i64,
    pub current_version: i32,
    pub owner_employee_id: Option<Uuid>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct VersionRow {
    pub id: Uuid,
    pub document_id: Uuid,
    pub version: i32,
    pub size_bytes: i64,
    pub change_note: String,
    pub created_by_user_id: Uuid,
    pub created_at: DateTime<Utc>,
    /// `unscanned`, `clean` or `infected` (infected rows are never stored).
    pub scan_status: String,
    pub scan_signature: String,
    pub scanned_at: Option<DateTime<Utc>>,
}

/// Upload failures that need status codes the shared [`ApiError`] does not
/// model: quota exhaustion is 413, an unavailable scanner is 503.
#[derive(Debug)]
pub(super) enum UploadError {
    Api(ApiError),
    QuotaExceeded { used: i64, limit: i64 },
    Infected { signature: String },
    ScanUnavailable(String),
}

impl From<ApiError> for UploadError {
    fn from(error: ApiError) -> Self {
        Self::Api(error)
    }
}

impl IntoResponse for UploadError {
    fn into_response(self) -> Response {
        match self {
            Self::Api(error) => error.into_response(),
            Self::QuotaExceeded { used, limit } => (
                StatusCode::PAYLOAD_TOO_LARGE,
                Json(serde_json::json!({
                    "error": {
                        "code": "DOCUMENT_QUOTA_EXCEEDED",
                        "message": format!(
                            "document storage quota exceeded: {used} of {limit} bytes already used"
                        ),
                        "used_bytes": used,
                        "limit_bytes": limit,
                    }
                })),
            )
                .into_response(),
            Self::Infected { signature } => (
                StatusCode::UNPROCESSABLE_ENTITY,
                Json(serde_json::json!({
                    "error": {
                        "code": "DOCUMENT_INFECTED",
                        "message": format!(
                            "document rejected: malware detected ({signature}); nothing was stored"
                        ),
                        "signature": signature,
                    }
                })),
            )
                .into_response(),
            Self::ScanUnavailable(detail) => (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(serde_json::json!({
                    "error": {
                        "code": "SCAN_UNAVAILABLE",
                        "message": format!(
                            "document could not be scanned and was not stored: {detail}"
                        ),
                    }
                })),
            )
                .into_response(),
        }
    }
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct SignatureRow {
    pub id: Uuid,
    pub document_id: Uuid,
    pub requested_from_user_id: Uuid,
    pub requested_by_user_id: Uuid,
    pub status: String,
    pub signature_text: String,
    pub signed_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct DocumentCreate {
    pub name: String,
    pub category: Option<String>,
    pub mime_type: String,
    pub content_base64: String,
    pub change_note: Option<String>,
    pub owner_employee_id: Option<Uuid>,
}

#[derive(Debug, Deserialize)]
pub(super) struct VersionCreate {
    pub content_base64: String,
    pub change_note: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct DocumentQuery {
    pub category: Option<String>,
    pub search: Option<String>,
    #[serde(flatten)]
    pub page: PageRequest,
}

#[derive(Debug, Deserialize)]
pub(super) struct SignatureCreate {
    pub user_id: Uuid,
}

#[derive(Debug, Deserialize)]
pub(super) struct SignatureRespond {
    pub action: String,
    pub signature_text: Option<String>,
}

fn decode_content(encoded: &str) -> ApiResult<Vec<u8>> {
    let bytes = STANDARD
        .decode(encoded.trim())
        .map_err(|_| ApiError::Validation("content_base64 is not valid base64".into()))?;
    if bytes.len() > MAX_CONTENT_BYTES {
        return Err(ApiError::Validation(format!(
            "document exceeds the {MAX_CONTENT_BYTES} byte upload limit"
        )));
    }
    Ok(bytes)
}

/// Text-like uploads keep an extracted copy for policy search and the AI
/// assistant. Binary formats (PDF/scans) stay opaque until a parser is wired.
fn extract_text(mime_type: &str, content: &[u8]) -> String {
    let text_like = mime_type.starts_with("text/")
        || mime_type.contains("json")
        || mime_type.contains("markdown");
    if !text_like {
        return String::new();
    }
    String::from_utf8_lossy(content)
        .chars()
        .take(MAX_TEXT_CHARS)
        .collect()
}

/// Runs the configured scanner before any bytes are stored. Infected content
/// is rejected with its signature; a scanner failure fails closed.
async fn scan_content(
    scanner: &MalwareScanning,
    content: &[u8],
) -> Result<ScanOutcome, UploadError> {
    let outcome = scanner
        .scan(content)
        .await
        .map_err(|error| UploadError::ScanUnavailable(error.to_string()))?;
    if let ScanOutcome::Infected { signature } = &outcome {
        return Err(UploadError::Infected {
            signature: signature.clone(),
        });
    }
    // Defense in depth behind the startup check in `MalwareScanning::from_env`:
    // even a manually wired no-op scanner must not produce unscanned stored
    // documents in production.
    if outcome == ScanOutcome::NotScanned && is_production_env() {
        return Err(UploadError::ScanUnavailable(
            "malware scanning is not configured (CLAMAV_HOST is not set)".into(),
        ));
    }
    Ok(outcome)
}

/// Download gate for one stored version, by its recorded scan status.
/// `clean` always passes. `unscanned` passes only outside production, where
/// the no-op scanner is an explicit local-dev choice (production refuses to
/// start without ClamAV, so unscanned rows there are legacy and stay sealed).
/// Anything else (`infected`, unknown states) never downloads.
fn ensure_downloadable(scan_status: &str, production: bool) -> ApiResult<()> {
    match scan_status {
        "clean" => Ok(()),
        "unscanned" if !production => Ok(()),
        _ => Err(ApiError::Conflict(format!(
            "document version cannot be downloaded: malware scan status is '{scan_status}'"
        ))),
    }
}

/// Effective quota in bytes: the first parseable value of tenant override then
/// platform default wins, falling back to the built-in default. Malformed
/// values are ignored; 0 or negative means unlimited.
fn effective_document_quota(tenant: Option<&str>, platform: Option<&str>) -> i64 {
    for raw in [tenant, platform].into_iter().flatten() {
        if let Ok(value) = raw.trim().parse::<i64>() {
            return value.max(0);
        }
    }
    DEFAULT_DOCUMENT_QUOTA_BYTES
}

/// Resolves the tenant's effective quota: override in `org.tenant_settings`,
/// then the platform default in `shared.platform_settings`.
async fn document_quota_bytes(db: &Db, tenant_id: Uuid) -> ApiResult<i64> {
    let tenant_value: Option<String> = sqlx::query_scalar(
        "SELECT value FROM org.tenant_settings WHERE tenant_id = $1 AND key = $2",
    )
    .bind(tenant_id)
    .bind(DOCUMENT_QUOTA_SETTING)
    .fetch_optional(db)
    .await
    .map_err(map_db_error)?;
    let platform_value: Option<String> =
        sqlx::query_scalar("SELECT value FROM shared.platform_settings WHERE key = $1")
            .bind(DOCUMENT_QUOTA_SETTING)
            .fetch_optional(db)
            .await
            .map_err(map_db_error)?;
    Ok(effective_document_quota(
        tenant_value.as_deref(),
        platform_value.as_deref(),
    ))
}

/// Bytes actually held for one tenant: every stored version, not just the
/// current one, because old versions keep their content.
async fn used_document_bytes<'e, E>(executor: E, tenant_id: Uuid) -> ApiResult<i64>
where
    E: sqlx::Executor<'e, Database = sqlx::Postgres>,
{
    sqlx::query_scalar(
        r#"SELECT COALESCE(SUM(size_bytes), 0)::bigint
           FROM org.document_versions WHERE tenant_id = $1"#,
    )
    .bind(tenant_id)
    .fetch_one(executor)
    .await
    .map_err(map_db_error)
}

/// Checks `incoming` bytes fit inside the tenant quota inside the caller's
/// transaction. The advisory lock serializes concurrent uploads for the tenant
/// so the sum check cannot be raced past the limit; an over-quota upload
/// returns before any row is written, so rollback leaves nothing stored.
async fn enforce_document_quota(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    tenant_id: Uuid,
    limit: i64,
    incoming: i64,
) -> Result<(), UploadError> {
    if limit <= 0 {
        return Ok(());
    }
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(tenant_id.to_string())
        .execute(&mut **tx)
        .await
        .map_err(map_db_error)?;
    let used = used_document_bytes(&mut **tx, tenant_id).await?;
    if used.saturating_add(incoming) > limit {
        return Err(UploadError::QuotaExceeded { used, limit });
    }
    Ok(())
}

async fn load_document(db: &Db, tenant_id: Uuid, id: Uuid) -> ApiResult<DocumentRow> {
    sqlx::query_as::<_, DocumentRow>(
        r#"SELECT id, name, category, mime_type, size_bytes, current_version,
                  owner_employee_id, created_at, updated_at
           FROM org.documents WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(tenant_id)
    .fetch_optional(db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)
}

pub(super) async fn create_document(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(scanner): Extension<MalwareScanning>,
    Json(body): Json<DocumentCreate>,
) -> Result<(StatusCode, Json<ApiResponse<DocumentRow>>), UploadError> {
    require(&user, "documents.manage")?;
    let content = decode_content(&body.content_base64)?;
    let outcome = scan_content(&scanner, &content).await?;
    let quota = document_quota_bytes(&db, user.tenant_id()).await?;
    let text = extract_text(&body.mime_type, &content);
    let mut tx = db.begin().await.map_err(map_db_error)?;
    enforce_document_quota(&mut tx, user.tenant_id(), quota, content.len() as i64).await?;
    let id: Uuid = sqlx::query_scalar(
        r#"INSERT INTO org.documents
           (tenant_id, name, category, mime_type, size_bytes, owner_employee_id, text_content, created_by_user_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id"#,
    )
    .bind(user.tenant_id())
    .bind(non_empty(&body.name, "name")?)
    .bind(body.category.unwrap_or_else(|| "general".into()))
    .bind(non_empty(&body.mime_type, "mime_type")?)
    .bind(content.len() as i64)
    .bind(body.owner_employee_id)
    .bind(&text)
    .bind(user.user_id())
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let scanned_at = (outcome != ScanOutcome::NotScanned).then(Utc::now);
    sqlx::query(
        r#"INSERT INTO org.document_versions
           (tenant_id, document_id, version, content, size_bytes, change_note, created_by_user_id,
            scan_status, scan_signature, scanned_at)
           VALUES ($1,$2,1,$3,$4,$5,$6,$7,$8,$9)"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(&content)
    .bind(content.len() as i64)
    .bind(body.change_note.unwrap_or_else(|| "initial upload".into()))
    .bind(user.user_id())
    .bind(outcome.status())
    .bind(outcome.signature())
    .bind(scanned_at)
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok((
        StatusCode::CREATED,
        Json(ApiResponse::new(
            load_document(&db, user.tenant_id(), id).await?,
        )),
    ))
}

/// documents.view is seeded for the plain employee role, so view-only
/// callers must not enumerate every tenant document: they see policy
/// documents plus documents owned by their own employee record.
/// documents.manage holders (HR/admin) see everything in the tenant.
async fn caller_employee_id(db: &Db, user: &AuthUser) -> ApiResult<Option<Uuid>> {
    sqlx::query_scalar("SELECT id FROM emp.employees WHERE user_id = $1 AND tenant_id = $2")
        .bind(user.user_id())
        .bind(user.tenant_id())
        .fetch_optional(db)
        .await
        .map_err(map_db_error)
}

async fn ensure_document_visible(db: &Db, user: &AuthUser, doc: &DocumentRow) -> ApiResult<()> {
    if user.has("documents.manage") || doc.category == "policy" {
        return Ok(());
    }
    let mine = caller_employee_id(db, user).await?;
    if mine.is_some() && doc.owner_employee_id == mine {
        Ok(())
    } else {
        Err(ApiError::NotFound)
    }
}

pub(super) async fn list_documents(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(query): Query<DocumentQuery>,
) -> ApiResult<Json<ApiResponse<Vec<DocumentRow>>>> {
    require(&user, "documents.view")?;
    let (_, per_page) = query.page.validated()?;
    let manage_all = user.has("documents.manage");
    let mine: Option<Uuid> = if manage_all {
        None
    } else {
        caller_employee_id(&db, &user).await?
    };
    let rows = sqlx::query_as::<_, DocumentRow>(
        r#"SELECT id, name, category, mime_type, size_bytes, current_version,
                  owner_employee_id, created_at, updated_at
           FROM org.documents
           WHERE tenant_id = $1
             AND ($2::text IS NULL OR category = $2)
             AND ($3::text IS NULL OR name ILIKE '%' || $3 || '%')
             AND ($6::boolean = true OR category = 'policy' OR owner_employee_id = $7)
           ORDER BY updated_at DESC LIMIT $4 OFFSET $5"#,
    )
    .bind(user.tenant_id())
    .bind(query.category)
    .bind(query.search)
    .bind(per_page)
    .bind(query.page.offset())
    .bind(manage_all)
    .bind(mine)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

#[derive(Debug, Serialize)]
pub(super) struct DocumentUsage {
    pub used_bytes: i64,
    /// `null` when the tenant has no limit (quota 0 or negative).
    pub limit_bytes: Option<i64>,
    /// Share of the limit already used, rounded to two decimals.
    pub percent: Option<f64>,
}

/// Current tenant's storage consumption against its effective quota.
pub(super) async fn document_usage(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<DocumentUsage>>> {
    require(&user, "documents.view")?;
    let used_bytes = used_document_bytes(&db, user.tenant_id()).await?;
    let quota = document_quota_bytes(&db, user.tenant_id()).await?;
    let limit_bytes = (quota > 0).then_some(quota);
    let percent = limit_bytes
        .map(|limit| ((used_bytes as f64) * 100.0 / (limit as f64) * 100.0).round() / 100.0);
    Ok(Json(ApiResponse::new(DocumentUsage {
        used_bytes,
        limit_bytes,
        percent,
    })))
}

pub(super) async fn list_versions(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<VersionRow>>>> {
    require(&user, "documents.view")?;
    let doc = load_document(&db, user.tenant_id(), id).await?;
    ensure_document_visible(&db, &user, &doc).await?;
    let rows = sqlx::query_as::<_, VersionRow>(
        r#"SELECT id, document_id, version, size_bytes, change_note, created_by_user_id, created_at,
                  scan_status, scan_signature, scanned_at
           FROM org.document_versions WHERE tenant_id = $1 AND document_id = $2
           ORDER BY version DESC"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn add_version(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(scanner): Extension<MalwareScanning>,
    Path(id): Path<Uuid>,
    Json(body): Json<VersionCreate>,
) -> Result<(StatusCode, Json<ApiResponse<VersionRow>>), UploadError> {
    require(&user, "documents.manage")?;
    let content = decode_content(&body.content_base64)?;
    let outcome = scan_content(&scanner, &content).await?;
    let quota = document_quota_bytes(&db, user.tenant_id()).await?;
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let current: Option<(String, i32)> = sqlx::query_as(
        "SELECT mime_type, current_version FROM org.documents WHERE id = $1 AND tenant_id = $2 FOR UPDATE",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let (mime_type, version) = current.ok_or(ApiError::NotFound)?;
    enforce_document_quota(&mut tx, user.tenant_id(), quota, content.len() as i64).await?;
    let next = version + 1;
    let scanned_at = (outcome != ScanOutcome::NotScanned).then(Utc::now);
    let row = sqlx::query_as::<_, VersionRow>(
        r#"INSERT INTO org.document_versions
           (tenant_id, document_id, version, content, size_bytes, change_note, created_by_user_id,
            scan_status, scan_signature, scanned_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
           RETURNING id, document_id, version, size_bytes, change_note, created_by_user_id, created_at,
                     scan_status, scan_signature, scanned_at"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(next)
    .bind(&content)
    .bind(content.len() as i64)
    .bind(body.change_note.unwrap_or_default())
    .bind(user.user_id())
    .bind(outcome.status())
    .bind(outcome.signature())
    .bind(scanned_at)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let text = extract_text(&mime_type, &content);
    sqlx::query(
        r#"UPDATE org.documents
           SET current_version = $3, size_bytes = $4, text_content = $5, updated_at = now()
           WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(next)
    .bind(content.len() as i64)
    .bind(&text)
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn download_version(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path((id, version)): Path<(Uuid, i32)>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "documents.view")?;
    let doc = load_document(&db, user.tenant_id(), id).await?;
    ensure_document_visible(&db, &user, &doc).await?;
    let row: Option<(Vec<u8>, String)> = sqlx::query_as(
        "SELECT content, scan_status FROM org.document_versions WHERE tenant_id = $1 AND document_id = $2 AND version = $3",
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(version)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let (content, scan_status) = row.ok_or(ApiError::NotFound)?;
    ensure_downloadable(&scan_status, is_production_env())?;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "name": doc.name,
        "mime_type": doc.mime_type,
        "version": version,
        "content_base64": STANDARD.encode(content),
    }))))
}

/// Re-runs the malware scan over an already-stored version and records the
/// new verdict. This is how legacy `unscanned` rows (stored before scanning
/// was mandatory) become downloadable again: a `clean` verdict unseals the
/// version, an `infected` verdict seals it and answers 422. Scanner errors
/// fail closed (503, previous status untouched).
pub(super) async fn rescan_version(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(scanner): Extension<MalwareScanning>,
    Path((id, version)): Path<(Uuid, i32)>,
) -> Result<Json<ApiResponse<VersionRow>>, UploadError> {
    require(&user, "documents.manage")?;
    let _doc = load_document(&db, user.tenant_id(), id).await?;
    let content: Option<Vec<u8>> = sqlx::query_scalar(
        "SELECT content FROM org.document_versions WHERE tenant_id = $1 AND document_id = $2 AND version = $3",
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(version)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let content = content.ok_or(ApiError::NotFound)?;
    let outcome = scanner
        .scan(&content)
        .await
        .map_err(|error| UploadError::ScanUnavailable(error.to_string()))?;
    if outcome == ScanOutcome::NotScanned && is_production_env() {
        return Err(UploadError::ScanUnavailable(
            "malware scanning is not configured (CLAMAV_HOST is not set)".into(),
        ));
    }
    let infected = matches!(outcome, ScanOutcome::Infected { .. });
    let row: VersionRow = sqlx::query_as(
        r#"UPDATE org.document_versions
           SET scan_status = $4, scan_signature = $5,
               scanned_at = CASE WHEN $4 = 'unscanned' THEN NULL ELSE now() END
           WHERE tenant_id = $1 AND document_id = $2 AND version = $3
           RETURNING id, document_id, version, size_bytes, change_note, created_by_user_id, created_at,
                     scan_status, scan_signature, scanned_at"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(version)
    .bind(outcome.status())
    .bind(outcome.signature())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    if infected {
        return Err(UploadError::Infected {
            signature: row.scan_signature.clone(),
        });
    }
    Ok(Json(ApiResponse::new(row)))
}

/// Presigned PUT target for the next version of a document. Only object
/// storage can hand out an external URL; the database-backed default keeps
/// the existing JSON upload path and answers 409 here.
pub(super) async fn create_upload_url(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(storage): Extension<DocumentStorage>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<PresignedUrl>>> {
    require(&user, "documents.manage")?;
    let doc = load_document(&db, user.tenant_id(), id).await?;
    // Uploads always target the next version so an existing binary is never
    // overwritten in place.
    let key = storage.object_key(user.tenant_id(), doc.id, doc.current_version + 1);
    let target = storage
        .presign_upload(&key, Duration::from_secs(SIGNED_URL_TTL_SECONDS))?
        .ok_or_else(|| {
            ApiError::Conflict(
                "document storage is database-backed; upload content with POST /api/v1/documents/{id}/versions"
                    .into(),
            )
        })?;
    Ok(Json(ApiResponse::new(target)))
}

/// Presigned GET target for the current version, scoped exactly like the
/// content download: documents.view plus the caller's document visibility.
pub(super) async fn create_download_url(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(storage): Extension<DocumentStorage>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<PresignedUrl>>> {
    require(&user, "documents.view")?;
    let doc = load_document(&db, user.tenant_id(), id).await?;
    ensure_document_visible(&db, &user, &doc).await?;
    // The presigned URL is a bearer grant for 15 minutes, so the scan gate
    // runs here, at issuance. A version row must exist and be downloadable;
    // otherwise the object may have arrived via an unscanned direct-upload path.
    let scan_status: Option<String> = sqlx::query_scalar(
        "SELECT scan_status FROM org.document_versions WHERE tenant_id = $1 AND document_id = $2 AND version = $3",
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(doc.current_version)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let status = scan_status.ok_or_else(|| {
        ApiError::Conflict(
            "document version is not available for download until its scan record exists".into(),
        )
    })?;
    ensure_downloadable(&status, is_production_env())?;
    let key = storage.object_key(user.tenant_id(), doc.id, doc.current_version);
    let target = storage
        .presign_download(&key, Duration::from_secs(SIGNED_URL_TTL_SECONDS))?
        .ok_or_else(|| {
            ApiError::Conflict(
                "document storage is database-backed; fetch content with GET /api/v1/documents/{id}/versions/{version}/content"
                    .into(),
            )
        })?;
    Ok(Json(ApiResponse::new(target)))
}

// ------------------------------------------------------------ Presigned upload intents (WM-DOC-01)

const UPLOAD_INTENT_TTL_SECONDS: i64 = 900;
const MAX_PRESIGNED_UPLOAD_BYTES: i64 = 1024 * 1024 * 100; // 100 MiB hard cap for presigned path

#[derive(Debug, Serialize, FromRow)]
pub(super) struct UploadIntentRow {
    pub id: Uuid,
    pub document_id: Uuid,
    pub intended_version: i32,
    pub object_key: String,
    pub expected_size_bytes: i64,
    pub content_type: String,
    pub expected_sha256: String,
    pub status: String,
    pub scan_status: String,
    pub scan_signature: String,
    pub expires_at: DateTime<Utc>,
    pub completed_version_id: Option<Uuid>,
    pub failure_reason: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct UploadIntentCreate {
    pub expected_size_bytes: i64,
    pub content_type: String,
    pub expected_sha256: Option<String>,
    pub idempotency_key: String,
    #[allow(dead_code)]
    pub change_note: Option<String>,
}

#[derive(Debug, Serialize)]
pub(super) struct UploadIntentCreated {
    pub intent: UploadIntentRow,
    pub upload: PresignedUrl,
}

#[derive(Debug, Deserialize)]
pub(super) struct UploadIntentComplete {
    pub idempotency_key: String,
}

fn ensure_scanner_configured(scanner: &MalwareScanning) -> Result<(), UploadError> {
    // Defense in depth: the presigned lifecycle must never produce an unscanned
    // downloadable version when no scanner inspects content.
    if !scanner.inspects_content() {
        return Err(UploadError::ScanUnavailable(
            "malware scanning is not configured (CLAMAV_HOST is not set); presigned uploads cannot be completed safely"
                .into(),
        ));
    }
    Ok(())
}

fn normalize_sha256(value: &str) -> ApiResult<String> {
    let trimmed = value.trim().to_ascii_lowercase();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    let ok = trimmed.len() == 64 && trimmed.chars().all(|c| c.is_ascii_hexdigit());
    if !ok {
        return Err(ApiError::Validation(
            "expected_sha256 must be a 64-character lowercase hex SHA-256 digest".into(),
        ));
    }
    Ok(trimmed)
}

fn hex_sha256(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn ensure_intent_key_matches(
    tenant_id: Uuid,
    intent_id: Uuid,
    document_id: Uuid,
    intended_version: i32,
    object_key: &str,
) -> ApiResult<()> {
    let prefix = format!(
        "tenant/{tenant_id}/quarantine/{intent_id}/documents/{document_id}/v{intended_version}"
    );
    if object_key != prefix {
        return Err(ApiError::Validation(
            "object key does not match the server-issued upload intent".into(),
        ));
    }
    Ok(())
}

fn sniff_magic_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"%PDF-") {
        return Some("application/pdf");
    }
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        return Some("image/png");
    }
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Some("image/jpeg");
    }
    if bytes.starts_with(b"PK\x03\x04") {
        return Some("application/zip");
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return Some("image/gif");
    }
    None
}

fn ensure_magic_matches_declared(content_type: &str, bytes: &[u8]) -> ApiResult<()> {
    let declared = content_type.trim().to_ascii_lowercase();
    let Some(sniffed) = sniff_magic_mime(bytes) else {
        // Unknown signatures are allowed for text-like types; we still require
        // the declared content type to be text/* for non-binary payloads.
        if declared.starts_with("text/")
            || declared.contains("json")
            || declared.contains("markdown")
            || declared == "application/octet-stream"
        {
            return Ok(());
        }
        return Err(ApiError::Validation(
            "uploaded content type could not be verified from file signature".into(),
        ));
    };
    let ok = match sniffed {
        "application/zip" => {
            declared == "application/zip"
                || declared
                    == "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                || declared == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                || declared
                    == "application/vnd.openxmlformats-officedocument.presentationml.presentation"
        }
        other => declared == other,
    };
    if !ok {
        return Err(ApiError::Validation(format!(
            "uploaded content signature ({sniffed}) does not match declared content type ({declared})"
        )));
    }
    Ok(())
}

async fn reserved_document_bytes<'e, E>(executor: E, tenant_id: Uuid) -> ApiResult<i64>
where
    E: sqlx::Executor<'e, Database = sqlx::Postgres>,
{
    sqlx::query_scalar(
        r#"SELECT COALESCE(SUM(bytes), 0)::bigint
           FROM org.document_quota_reservations
           WHERE tenant_id = $1 AND status = 'reserved'"#,
    )
    .bind(tenant_id)
    .fetch_one(executor)
    .await
    .map_err(map_db_error)
}

async fn enforce_document_quota_with_reservations(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    tenant_id: Uuid,
    limit: i64,
    incoming: i64,
) -> Result<(), UploadError> {
    if limit <= 0 {
        return Ok(());
    }
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(tenant_id.to_string())
        .execute(&mut **tx)
        .await
        .map_err(map_db_error)?;
    let used = used_document_bytes(&mut **tx, tenant_id).await?;
    let reserved = reserved_document_bytes(&mut **tx, tenant_id).await?;
    let total = used.saturating_add(reserved).saturating_add(incoming);
    if total > limit {
        return Err(UploadError::QuotaExceeded {
            used: used.saturating_add(reserved),
            limit,
        });
    }
    Ok(())
}

async fn load_upload_intent(
    db: &Db,
    tenant_id: Uuid,
    document_id: Uuid,
    intent_id: Uuid,
) -> ApiResult<UploadIntentRow> {
    sqlx::query_as::<_, UploadIntentRow>(
        r#"SELECT id, document_id, intended_version, object_key, expected_size_bytes, content_type,
                  expected_sha256, status, scan_status, scan_signature, expires_at,
                  completed_version_id, failure_reason, created_at, updated_at
           FROM org.document_upload_intents
           WHERE id = $1 AND document_id = $2 AND tenant_id = $3"#,
    )
    .bind(intent_id)
    .bind(document_id)
    .bind(tenant_id)
    .fetch_optional(db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)
}

async fn mark_intent_failed(
    db: &Db,
    tenant_id: Uuid,
    intent_id: Uuid,
    status: &str,
    scan_status: &str,
    reason: &str,
) {
    let _ = sqlx::query(
        r#"UPDATE org.document_upload_intents
           SET status = $3, scan_status = $4, failure_reason = $5, updated_at = now()
           WHERE id = $1 AND tenant_id = $2 AND completed_version_id IS NULL"#,
    )
    .bind(intent_id)
    .bind(tenant_id)
    .bind(status)
    .bind(scan_status)
    .bind(sanitize_failure_reason(reason))
    .execute(db)
    .await;
    let _ = sqlx::query(
        r#"UPDATE org.document_quota_reservations
           SET status = 'released', updated_at = now()
           WHERE intent_id = $1 AND tenant_id = $2 AND status = 'reserved'"#,
    )
    .bind(intent_id)
    .bind(tenant_id)
    .execute(db)
    .await;
}

fn sanitize_failure_reason(reason: &str) -> String {
    reason.chars().take(300).collect()
}

async fn fetch_verified_object(
    storage: &DocumentStorage,
    intent: &UploadIntentRow,
) -> Result<Vec<u8>, UploadError> {
    let head = storage
        .presign_head(&intent.object_key, Duration::from_secs(60))
        .map_err(UploadError::Api)?
        .ok_or_else(|| {
            UploadError::Api(ApiError::Conflict(
                "document storage does not support presigned verification".into(),
            ))
        })?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| UploadError::ScanUnavailable(format!("http client error: {e}")))?;

    let head_resp =
        client.head(&head.url).send().await.map_err(|e| {
            UploadError::Api(ApiError::Conflict(format!("object HEAD failed: {e}")))
        })?;
    if head_resp.status() == reqwest::StatusCode::NOT_FOUND {
        return Err(UploadError::Api(ApiError::NotFound));
    }
    if !head_resp.status().is_success() {
        return Err(UploadError::Api(ApiError::Conflict(format!(
            "object HEAD failed with status {}",
            head_resp.status()
        ))));
    }
    if let Some(len) = head_resp.headers().get(reqwest::header::CONTENT_LENGTH) {
        let len = len
            .to_str()
            .ok()
            .and_then(|v| v.parse::<i64>().ok())
            .ok_or_else(|| {
                UploadError::Api(ApiError::Validation("invalid object content length".into()))
            })?;
        if len != intent.expected_size_bytes {
            return Err(UploadError::Api(ApiError::Validation(format!(
                "object size mismatch: expected {}, got {}",
                intent.expected_size_bytes, len
            ))));
        }
    }
    if let Some(ct) = head_resp.headers().get(reqwest::header::CONTENT_TYPE) {
        let ct = ct.to_str().unwrap_or_default().to_ascii_lowercase();
        let expected = intent.content_type.trim().to_ascii_lowercase();
        // allow charset parameter
        let ct_main = ct.split(';').next().unwrap_or("").trim();
        if !ct_main.is_empty() && ct_main != expected {
            return Err(UploadError::Api(ApiError::Validation(format!(
                "object content type mismatch: expected {expected}, got {ct_main}"
            ))));
        }
    }

    let get = storage
        .presign_download(&intent.object_key, Duration::from_secs(60))
        .map_err(UploadError::Api)?
        .ok_or_else(|| {
            UploadError::Api(ApiError::Conflict(
                "document storage does not support presigned verification".into(),
            ))
        })?;
    let get_resp = client
        .get(&get.url)
        .send()
        .await
        .map_err(|e| UploadError::Api(ApiError::Conflict(format!("object GET failed: {e}"))))?;
    if get_resp.status() == reqwest::StatusCode::NOT_FOUND {
        return Err(UploadError::Api(ApiError::NotFound));
    }
    if !get_resp.status().is_success() {
        return Err(UploadError::Api(ApiError::Conflict(format!(
            "object GET failed with status {}",
            get_resp.status()
        ))));
    }
    let bytes = get_resp
        .bytes()
        .await
        .map_err(|e| UploadError::Api(ApiError::Conflict(format!("object read failed: {e}"))))?;
    if bytes.len() as i64 != intent.expected_size_bytes {
        return Err(UploadError::Api(ApiError::Validation(format!(
            "object size mismatch: expected {}, got {}",
            intent.expected_size_bytes,
            bytes.len()
        ))));
    }
    if intent.expected_size_bytes > MAX_CONTENT_BYTES as i64 {
        // The presigned path allows larger than inline base64 path but still bounded.
        // MAX_PRESIGNED_UPLOAD_BYTES is enforced at intent creation; allow here.
    }
    let bytes = bytes.to_vec();
    if !intent.expected_sha256.is_empty() {
        let actual = hex_sha256(&bytes);
        if actual != intent.expected_sha256 {
            return Err(UploadError::Api(ApiError::Validation(
                "object checksum mismatch".into(),
            )));
        }
    }
    ensure_magic_matches_declared(&intent.content_type, &bytes)?;
    Ok(bytes)
}

pub(super) async fn create_upload_intent(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(storage): Extension<DocumentStorage>,
    Extension(scanner): Extension<MalwareScanning>,
    Path(document_id): Path<Uuid>,
    Json(body): Json<UploadIntentCreate>,
) -> Result<(StatusCode, Json<ApiResponse<UploadIntentCreated>>), UploadError> {
    require(&user, "documents.manage")?;
    ensure_scanner_configured(&scanner)?;

    let idempotency_key = non_empty(&body.idempotency_key, "idempotency_key")?;
    if body.expected_size_bytes <= 0 {
        return Err(ApiError::Validation("expected_size_bytes must be positive".into()).into());
    }
    if body.expected_size_bytes > MAX_PRESIGNED_UPLOAD_BYTES {
        return Err(ApiError::Validation(format!(
            "expected_size_bytes exceeds the {MAX_PRESIGNED_UPLOAD_BYTES} byte limit"
        ))
        .into());
    }
    let content_type = non_empty(&body.content_type, "content_type")?.to_ascii_lowercase();
    let expected_sha256 = normalize_sha256(body.expected_sha256.as_deref().unwrap_or(""))?;

    // Idempotent replay: return existing intent for same tenant+key.
    if let Some(existing) = sqlx::query_as::<_, UploadIntentRow>(
        r#"SELECT id, document_id, intended_version, object_key, expected_size_bytes, content_type,
                  expected_sha256, status, scan_status, scan_signature, expires_at,
                  completed_version_id, failure_reason, created_at, updated_at
           FROM org.document_upload_intents
           WHERE tenant_id = $1 AND idempotency_key = $2"#,
    )
    .bind(user.tenant_id())
    .bind(&idempotency_key)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    {
        if existing.document_id != document_id {
            return Err(ApiError::Conflict(
                "idempotency key already used for a different document".into(),
            )
            .into());
        }
        // Return a fresh presigned URL for the same intent if still usable.
        let upload = storage
            .presign_upload(&existing.object_key, Duration::from_secs(SIGNED_URL_TTL_SECONDS))
            .map_err(UploadError::Api)?
            .ok_or_else(|| {
                UploadError::Api(ApiError::Conflict(
                    "document storage is database-backed; upload content with POST /api/v1/documents/{id}/versions"
                        .into(),
                ))
            })?;
        return Ok((
            StatusCode::OK,
            Json(ApiResponse::new(UploadIntentCreated {
                intent: existing,
                upload,
            })),
        ));
    }

    let quota = document_quota_bytes(&db, user.tenant_id()).await?;
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let doc: Option<(i32,)> = sqlx::query_as(
        "SELECT current_version FROM org.documents WHERE id = $1 AND tenant_id = $2 FOR UPDATE",
    )
    .bind(document_id)
    .bind(user.tenant_id())
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let (current_version,) = doc.ok_or(ApiError::NotFound)?;
    let intended_version = current_version + 1;
    let intent_id = Uuid::new_v4();

    let object_key =
        storage.object_key_for_intent(user.tenant_id(), intent_id, document_id, intended_version);
    ensure_intent_key_matches(
        user.tenant_id(),
        intent_id,
        document_id,
        intended_version,
        &object_key,
    )?;

    enforce_document_quota_with_reservations(
        &mut tx,
        user.tenant_id(),
        quota,
        body.expected_size_bytes,
    )
    .await?;

    let expires_at = Utc::now() + chrono::Duration::seconds(UPLOAD_INTENT_TTL_SECONDS);
    let _intent = sqlx::query_as::<_, UploadIntentRow>(
        r#"INSERT INTO org.document_upload_intents
           (id, tenant_id, document_id, intended_version, object_key, expected_size_bytes, content_type,
            expected_sha256, status, scan_status, idempotency_key, expires_at, created_by_user_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'upload_authorized','pending',$9,$10,$11)
           RETURNING id, document_id, intended_version, object_key, expected_size_bytes, content_type,
                     expected_sha256, status, scan_status, scan_signature, expires_at,
                     completed_version_id, failure_reason, created_at, updated_at"#,
    )
    .bind(intent_id)
    .bind(user.tenant_id())
    .bind(document_id)
    .bind(intended_version)
    .bind(&object_key)
    .bind(body.expected_size_bytes)
    .bind(&content_type)
    .bind(&expected_sha256)
    .bind(&idempotency_key)
    .bind(expires_at)
    .bind(user.user_id())
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    sqlx::query(
        r#"INSERT INTO org.document_quota_reservations (tenant_id, intent_id, bytes, status)
           VALUES ($1,$2,$3,'reserved')"#,
    )
    .bind(user.tenant_id())
    .bind(intent_id)
    .bind(body.expected_size_bytes)
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;

    let upload = storage
        .presign_upload(&object_key, Duration::from_secs(SIGNED_URL_TTL_SECONDS))
        .map_err(UploadError::Api)?
        .ok_or_else(|| {
            UploadError::Api(ApiError::Conflict(
                "document storage is database-backed; upload content with POST /api/v1/documents/{id}/versions"
                    .into(),
            ))
        })?;

    // Mark pending (URL issued).
    let intent = sqlx::query_as::<_, UploadIntentRow>(
        r#"UPDATE org.document_upload_intents SET status = 'upload_pending', updated_at = now()
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, document_id, intended_version, object_key, expected_size_bytes, content_type,
                     expected_sha256, status, scan_status, scan_signature, expires_at,
                     completed_version_id, failure_reason, created_at, updated_at"#,
    )
    .bind(intent_id)
    .bind(user.tenant_id())
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    tx.commit().await.map_err(map_db_error)?;
    Ok((
        StatusCode::CREATED,
        Json(ApiResponse::new(UploadIntentCreated { intent, upload })),
    ))
}

pub(super) async fn get_upload_intent(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path((document_id, intent_id)): Path<(Uuid, Uuid)>,
) -> ApiResult<Json<ApiResponse<UploadIntentRow>>> {
    require(&user, "documents.manage")?;
    let _doc = load_document(&db, user.tenant_id(), document_id).await?;
    let intent = load_upload_intent(&db, user.tenant_id(), document_id, intent_id).await?;
    Ok(Json(ApiResponse::new(intent)))
}

pub(super) async fn complete_upload_intent(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(storage): Extension<DocumentStorage>,
    Extension(scanner): Extension<MalwareScanning>,
    Path((document_id, intent_id)): Path<(Uuid, Uuid)>,
    Json(body): Json<UploadIntentComplete>,
) -> Result<Json<ApiResponse<UploadIntentRow>>, UploadError> {
    require(&user, "documents.manage")?;
    ensure_scanner_configured(&scanner)?;
    let idempotency_key = non_empty(&body.idempotency_key, "idempotency_key")?;

    let intent = load_upload_intent(&db, user.tenant_id(), document_id, intent_id).await?;
    if intent.completed_version_id.is_some() && intent.status == "clean" {
        if body.idempotency_key.trim() != idempotency_key {
            return Err(ApiError::Validation("idempotency_key mismatch".into()).into());
        }
        return Ok(Json(ApiResponse::new(intent)));
    }
    // Idempotency: if same key was used and intent already completed, return it.
    // (We rely on stored intent idempotency key; load it for check.)
    let stored_key: Option<String> = sqlx::query_scalar(
        "SELECT idempotency_key FROM org.document_upload_intents WHERE id = $1 AND tenant_id = $2",
    )
    .bind(intent_id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let stored_key = stored_key.ok_or(ApiError::NotFound)?;
    if stored_key != idempotency_key {
        return Err(ApiError::Conflict("idempotency key mismatch for upload intent".into()).into());
    }
    if intent.completed_version_id.is_some() {
        return Ok(Json(ApiResponse::new(intent)));
    }
    if intent.expires_at < Utc::now() {
        mark_intent_failed(
            &db,
            user.tenant_id(),
            intent_id,
            "expired",
            "failed",
            "upload intent expired",
        )
        .await;
        return Err(ApiError::Conflict("upload intent has expired".into()).into());
    }
    if matches!(
        intent.status.as_str(),
        "rejected" | "failed" | "expired" | "deleted"
    ) {
        return Err(ApiError::Conflict(format!(
            "upload intent cannot be completed in status '{}'",
            intent.status
        ))
        .into());
    }

    // Mark upload completed/object verification phase.
    sqlx::query(
        r#"UPDATE org.document_upload_intents
           SET status = 'upload_completed', updated_at = now()
           WHERE id = $1 AND tenant_id = $2 AND completed_version_id IS NULL"#,
    )
    .bind(intent_id)
    .bind(user.tenant_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;

    ensure_intent_key_matches(
        user.tenant_id(),
        intent_id,
        document_id,
        intent.intended_version,
        &intent.object_key,
    )?;

    // Server-side verification (HEAD/size/type) + download for checksum/magic/scan.
    let bytes = match fetch_verified_object(&storage, &intent).await {
        Ok(bytes) => bytes,
        Err(err) => {
            let reason = match &err {
                UploadError::Api(ApiError::NotFound) => "uploaded object not found".to_string(),
                UploadError::Api(ApiError::Validation(msg)) => sanitize_failure_reason(msg),
                UploadError::Api(other) => sanitize_failure_reason(&other.to_string()),
                UploadError::ScanUnavailable(msg) => sanitize_failure_reason(msg),
                UploadError::QuotaExceeded { .. } => "quota exceeded".to_string(),
                UploadError::Infected { signature } => format!("infected: {signature}"),
            };
            mark_intent_failed(
                &db,
                user.tenant_id(),
                intent_id,
                "failed",
                "failed",
                &reason,
            )
            .await;
            return Err(err);
        }
    };

    sqlx::query(
        r#"UPDATE org.document_upload_intents
           SET status = 'object_verified', updated_at = now()
           WHERE id = $1 AND tenant_id = $2 AND completed_version_id IS NULL"#,
    )
    .bind(intent_id)
    .bind(user.tenant_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;

    // Scan (fail closed).
    sqlx::query(
        r#"UPDATE org.document_upload_intents
           SET status = 'scanning', scan_status = 'scanning', updated_at = now()
           WHERE id = $1 AND tenant_id = $2 AND completed_version_id IS NULL"#,
    )
    .bind(intent_id)
    .bind(user.tenant_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;

    let outcome = match scanner.scan(&bytes).await {
        Ok(outcome) => outcome,
        Err(error) => {
            mark_intent_failed(
                &db,
                user.tenant_id(),
                intent_id,
                "failed",
                "failed",
                &sanitize_failure_reason(&error.to_string()),
            )
            .await;
            return Err(UploadError::ScanUnavailable(error.to_string()));
        }
    };
    if outcome == ScanOutcome::NotScanned {
        mark_intent_failed(
            &db,
            user.tenant_id(),
            intent_id,
            "failed",
            "failed",
            "scanner returned unscanned",
        )
        .await;
        return Err(UploadError::ScanUnavailable(
            "malware scanning did not produce a verdict".into(),
        ));
    }
    if let ScanOutcome::Infected { signature } = &outcome {
        let sig = signature.clone();
        let _ = sqlx::query(
            r#"UPDATE org.document_upload_intents
               SET status = 'rejected', scan_status = 'infected', scan_signature = $3,
                   failure_reason = $4, updated_at = now()
               WHERE id = $1 AND tenant_id = $2 AND completed_version_id IS NULL"#,
        )
        .bind(intent_id)
        .bind(user.tenant_id())
        .bind(&sig)
        .bind(format!("malware detected: {sig}"))
        .execute(&db)
        .await;
        let _ = sqlx::query(
            r#"UPDATE org.document_quota_reservations SET status='released', updated_at=now()
               WHERE intent_id=$1 AND tenant_id=$2 AND status='reserved'"#,
        )
        .bind(intent_id)
        .bind(user.tenant_id())
        .execute(&db)
        .await;
        return Err(UploadError::Infected { signature: sig });
    }

    // Commit version + mark reservation committed in one transaction.
    let mut tx = db.begin().await.map_err(map_db_error)?;
    // Lock intent row for concurrent completion.
    let locked: Option<(Option<Uuid>, String, String, String, i64)> = sqlx::query_as(
        r#"SELECT completed_version_id, idempotency_key, status, content_type, expected_size_bytes
           FROM org.document_upload_intents
           WHERE id = $1 AND tenant_id = $2
           FOR UPDATE"#,
    )
    .bind(intent_id)
    .bind(user.tenant_id())
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let (completed_version_id, locked_key, locked_status, locked_content_type, locked_size) =
        locked.ok_or(ApiError::NotFound)?;
    if locked_key != idempotency_key {
        return Err(UploadError::Api(ApiError::Conflict(
            "idempotency key mismatch for upload intent".into(),
        )));
    }
    if let Some(version_id) = completed_version_id {
        let existing = sqlx::query_as::<_, UploadIntentRow>(
            r#"SELECT id, document_id, intended_version, object_key, expected_size_bytes, content_type,
                      expected_sha256, status, scan_status, scan_signature, expires_at,
                      completed_version_id, failure_reason, created_at, updated_at
               FROM org.document_upload_intents WHERE id = $1 AND tenant_id = $2"#,
        )
        .bind(intent_id)
        .bind(user.tenant_id())
        .fetch_one(&mut *tx)
        .await
        .map_err(map_db_error)?;
        tx.commit().await.map_err(map_db_error)?;
        let _ = version_id;
        return Ok(Json(ApiResponse::new(existing)));
    }
    if matches!(
        locked_status.as_str(),
        "rejected" | "failed" | "expired" | "deleted" | "clean"
    ) {
        return Err(UploadError::Api(ApiError::Conflict(format!(
            "upload intent cannot be completed in status '{locked_status}'"
        ))));
    }
    // Re-validate key invariants under lock.
    if locked_content_type != intent.content_type || locked_size != intent.expected_size_bytes {
        return Err(UploadError::Api(ApiError::Conflict(
            "upload intent metadata changed".into(),
        )));
    }

    // Lock document row and ensure version still matches.
    let current: Option<(String, i32)> = sqlx::query_as(
        "SELECT mime_type, current_version FROM org.documents WHERE id = $1 AND tenant_id = $2 FOR UPDATE",
    )
    .bind(document_id)
    .bind(user.tenant_id())
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let (_mime_type, current_version) = current.ok_or(ApiError::NotFound)?;
    let expected_version = current_version + 1;
    if expected_version != intent.intended_version {
        sqlx::query("UPDATE org.document_quota_reservations SET status='released', updated_at=now() WHERE intent_id=$1 AND tenant_id=$2 AND status='reserved'")
            .bind(intent_id).bind(user.tenant_id()).execute(&mut *tx).await.map_err(map_db_error)?;
        sqlx::query("UPDATE org.document_upload_intents SET status='failed', scan_status='failed', failure_reason='document version changed; create a new intent', updated_at=now() WHERE id=$1 AND tenant_id=$2")
            .bind(intent_id).bind(user.tenant_id()).execute(&mut *tx).await.map_err(map_db_error)?;
        tx.commit().await.map_err(map_db_error)?;
        return Err(UploadError::Api(ApiError::Conflict(
            "document version changed since upload intent was created; create a new intent".into(),
        )));
    }

    // Ensure quota reservation exists and is reserved; commit it.
    let res: Option<(String, i64)> = sqlx::query_as(
        "SELECT status, bytes FROM org.document_quota_reservations WHERE intent_id = $1 AND tenant_id = $2 FOR UPDATE",
    )
    .bind(intent_id)
    .bind(user.tenant_id())
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let Some((res_status, reserved_bytes)) = res else {
        sqlx::query("UPDATE org.document_upload_intents SET status='failed', scan_status='failed', failure_reason='quota reservation missing', updated_at=now() WHERE id=$1 AND tenant_id=$2")
            .bind(intent_id).bind(user.tenant_id()).execute(&mut *tx).await.map_err(map_db_error)?;
        tx.commit().await.map_err(map_db_error)?;
        return Err(UploadError::Api(ApiError::Conflict(
            "quota reservation missing for upload intent".into(),
        )));
    };
    if res_status != "reserved" {
        tx.rollback().await.map_err(map_db_error)?;
        return Err(UploadError::Api(ApiError::Conflict(
            "quota reservation is not active".into(),
        )));
    }
    // Final quota safety check under lock (defense in depth).
    let quota = document_quota_bytes_via(&mut tx, user.tenant_id()).await?;
    if quota > 0 {
        sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
            .bind(user.tenant_id().to_string())
            .execute(&mut *tx)
            .await
            .map_err(map_db_error)?;
        let used = used_document_bytes(&mut *tx, user.tenant_id()).await?;
        // reserved bytes include this reservation; allow this one.
        let reserved_total = reserved_document_bytes(&mut *tx, user.tenant_id()).await?;
        let other_reserved = (reserved_total - reserved_bytes).max(0);
        if used
            .saturating_add(other_reserved)
            .saturating_add(bytes.len() as i64)
            > quota
        {
            sqlx::query(
                "UPDATE org.document_quota_reservations SET status='released', updated_at=now() WHERE intent_id=$1 AND tenant_id=$2 AND status='reserved'",
            )
            .bind(intent_id)
            .bind(user.tenant_id())
            .execute(&mut *tx)
            .await
            .map_err(map_db_error)?;
            sqlx::query(
                "UPDATE org.document_upload_intents SET status='failed', scan_status='failed', failure_reason='quota exceeded at completion', updated_at=now() WHERE id=$1 AND tenant_id=$2",
            )
            .bind(intent_id)
            .bind(user.tenant_id())
            .execute(&mut *tx)
            .await
            .map_err(map_db_error)?;
            tx.commit().await.map_err(map_db_error)?;
            return Err(UploadError::QuotaExceeded {
                used: used.saturating_add(other_reserved),
                limit: quota,
            });
        }
    }

    let scanned_at = Some(Utc::now());
    let version_row = sqlx::query_as::<_, VersionRow>(
        r#"INSERT INTO org.document_versions
           (tenant_id, document_id, version, content, size_bytes, change_note, created_by_user_id,
            scan_status, scan_signature, scanned_at, storage_backend, object_key, content_sha256)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'s3',$11,$12)
           RETURNING id, document_id, version, size_bytes, change_note, created_by_user_id, created_at,
                     scan_status, scan_signature, scanned_at"#,
    )
    .bind(user.tenant_id())
    .bind(document_id)
    .bind(intent.intended_version)
    .bind(&bytes)
    .bind(bytes.len() as i64)
    .bind("uploaded via presigned intent")
    .bind(user.user_id())
    .bind(outcome.status())
    .bind(outcome.signature())
    .bind(scanned_at)
    .bind(&intent.object_key)
    .bind(hex_sha256(&bytes))
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    let text = extract_text(&intent.content_type, &bytes);
    sqlx::query(
        r#"UPDATE org.documents
           SET current_version = $3, size_bytes = $4, text_content = $5, mime_type = $6, updated_at = now()
           WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(document_id)
    .bind(user.tenant_id())
    .bind(intent.intended_version)
    .bind(bytes.len() as i64)
    .bind(&text)
    .bind(&intent.content_type)
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;

    sqlx::query(
        r#"UPDATE org.document_quota_reservations
           SET status='committed', updated_at=now()
           WHERE intent_id=$1 AND tenant_id=$2 AND status='reserved'"#,
    )
    .bind(intent_id)
    .bind(user.tenant_id())
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;

    let updated_intent = sqlx::query_as::<_, UploadIntentRow>(
        r#"UPDATE org.document_upload_intents
           SET status='clean', scan_status=$3, scan_signature=$4, completed_version_id=$5,
               completed_at=now(), updated_at=now(), failure_reason=''
           WHERE id=$1 AND tenant_id=$2
           RETURNING id, document_id, intended_version, object_key, expected_size_bytes, content_type,
                     expected_sha256, status, scan_status, scan_signature, expires_at,
                     completed_version_id, failure_reason, created_at, updated_at"#,
    )
    .bind(intent_id)
    .bind(user.tenant_id())
    .bind(outcome.status())
    .bind(outcome.signature())
    .bind(version_row.id)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    tx.commit().await.map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(updated_intent)))
}

async fn document_quota_bytes_via(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    tenant_id: Uuid,
) -> ApiResult<i64> {
    let tenant_value: Option<String> = sqlx::query_scalar(
        "SELECT value FROM org.tenant_settings WHERE tenant_id = $1 AND key = $2",
    )
    .bind(tenant_id)
    .bind(DOCUMENT_QUOTA_SETTING)
    .fetch_optional(&mut **tx)
    .await
    .map_err(map_db_error)?;
    let platform_value: Option<String> =
        sqlx::query_scalar("SELECT value FROM shared.platform_settings WHERE key = $1")
            .bind(DOCUMENT_QUOTA_SETTING)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_db_error)?;
    Ok(effective_document_quota(
        tenant_value.as_deref(),
        platform_value.as_deref(),
    ))
}

#[derive(Debug, Serialize)]
pub(super) struct ReconcileReport {
    pub expired: u64,
    pub stuck_failed: u64,
}

pub(super) async fn reconcile_upload_intents(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<ReconcileReport>>> {
    require(&user, "documents.manage")?;
    let expired = sqlx::query(
        r#"UPDATE org.document_upload_intents
           SET status='expired', scan_status=CASE WHEN scan_status='clean' THEN scan_status ELSE 'failed' END,
               failure_reason='expired before completion', updated_at=now()
           WHERE tenant_id=$1 AND completed_version_id IS NULL
             AND expires_at < now()
             AND status IN ('upload_requested','upload_authorized','upload_pending','upload_completed','object_verified','scan_pending','scanning')"#,
    )
    .bind(user.tenant_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?
    .rows_affected();

    let _ = sqlx::query(
        r#"UPDATE org.document_quota_reservations r
           SET status='released', updated_at=now()
           FROM org.document_upload_intents i
           WHERE r.intent_id=i.id AND r.tenant_id=$1 AND i.tenant_id=$1
             AND r.status='reserved' AND i.status IN ('expired','failed','rejected','deleted')"#,
    )
    .bind(user.tenant_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;

    let stuck_failed = sqlx::query(
        r#"UPDATE org.document_upload_intents
           SET status='failed', scan_status='failed', failure_reason='stuck upload lifecycle; reconciled', updated_at=now()
           WHERE tenant_id=$1 AND completed_version_id IS NULL
             AND status IN ('upload_completed','object_verified','scan_pending','scanning')
             AND updated_at < now() - interval '15 minutes'"#,
    )
    .bind(user.tenant_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?
    .rows_affected();

    let _ = sqlx::query(
        r#"UPDATE org.document_quota_reservations r
           SET status='released', updated_at=now()
           FROM org.document_upload_intents i
           WHERE r.intent_id=i.id AND r.tenant_id=$1 AND i.tenant_id=$1
             AND r.status='reserved' AND i.status IN ('expired','failed','rejected','deleted')"#,
    )
    .bind(user.tenant_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(ReconcileReport {
        expired,
        stuck_failed,
    })))
}

pub(super) async fn create_signature_request(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<SignatureCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<SignatureRow>>)> {
    require(&user, "documents.manage")?;
    let _ = load_document(&db, user.tenant_id(), id).await?;
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM auth.users WHERE id = $1 AND tenant_id = $2)",
    )
    .bind(body.user_id)
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    if !exists {
        return Err(ApiError::Validation(
            "signer user not found in your tenant".into(),
        ));
    }
    let row = sqlx::query_as::<_, SignatureRow>(
        r#"INSERT INTO org.document_signature_requests
           (tenant_id, document_id, requested_from_user_id, requested_by_user_id)
           VALUES ($1,$2,$3,$4)
           RETURNING id, document_id, requested_from_user_id, requested_by_user_id, status, signature_text, signed_at, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(body.user_id)
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_signature_requests(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<SignatureRow>>>> {
    let _ = load_document(&db, user.tenant_id(), id).await?;
    let rows = sqlx::query_as::<_, SignatureRow>(
        r#"SELECT id, document_id, requested_from_user_id, requested_by_user_id, status, signature_text, signed_at, created_at
           FROM org.document_signature_requests
           WHERE tenant_id = $1 AND document_id = $2
             AND ($3::boolean = true OR requested_from_user_id = $4 OR requested_by_user_id = $4)
           ORDER BY created_at DESC"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(user.has("documents.manage"))
    .bind(user.user_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    // Signers without documents.view still see their own requests; the query
    // above already scopes everyone else to rows involving them.
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn my_signature_requests(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<SignatureRow>>>> {
    let rows = sqlx::query_as::<_, SignatureRow>(
        r#"SELECT id, document_id, requested_from_user_id, requested_by_user_id, status, signature_text, signed_at, created_at
           FROM org.document_signature_requests
           WHERE tenant_id = $1 AND requested_from_user_id = $2
           ORDER BY created_at DESC"#,
    )
    .bind(user.tenant_id())
    .bind(user.user_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn respond_signature(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<SignatureRespond>,
) -> ApiResult<Json<ApiResponse<SignatureRow>>> {
    let status = match body.action.trim().to_lowercase().as_str() {
        "sign" => "signed",
        "decline" => "declined",
        _ => {
            return Err(ApiError::Validation(
                "action must be sign or decline".into(),
            ));
        }
    };
    if status == "signed"
        && body
            .signature_text
            .as_deref()
            .map(str::trim)
            .unwrap_or("")
            .is_empty()
    {
        return Err(ApiError::Validation(
            "signature_text is required to sign".into(),
        ));
    }
    let updated = sqlx::query(
        r#"UPDATE org.document_signature_requests
           SET status = $3, signature_text = $4,
               signed_at = CASE WHEN $3 = 'signed' THEN now() ELSE signed_at END
           WHERE id = $1 AND tenant_id = $2 AND requested_from_user_id = $5 AND status = 'pending'"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(status)
    .bind(body.signature_text.unwrap_or_default())
    .bind(user.user_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    if updated.rows_affected() == 0 {
        return Err(ApiError::Conflict(
            "signature request is not pending for you".into(),
        ));
    }
    let row = sqlx::query_as::<_, SignatureRow>(
        r#"SELECT id, document_id, requested_from_user_id, requested_by_user_id, status, signature_text, signed_at, created_at
           FROM org.document_signature_requests WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}

// ------------------------------------------------------------ Document templates

#[derive(Debug, Serialize, FromRow)]
pub(super) struct DocumentTemplateRow {
    pub id: Uuid,
    pub name: String,
    pub category: String,
    pub body_template: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct TemplateCreate {
    pub name: String,
    pub category: Option<String>,
    pub body_template: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct TemplateGenerate {
    pub name: String,
    pub variables: Option<serde_json::Value>,
    pub owner_employee_id: Option<Uuid>,
}

/// Substitutes `{key}` placeholders from primitive variable values; unknown
/// placeholders stay visible so template mistakes are obvious in the output.
fn render_document_template(template: &str, variables: &serde_json::Value) -> String {
    let mut out = template.to_string();
    if let Some(map) = variables.as_object() {
        for (key, value) in map {
            let replacement = match value {
                serde_json::Value::String(s) => s.clone(),
                serde_json::Value::Number(n) => n.to_string(),
                serde_json::Value::Bool(b) => b.to_string(),
                _ => continue,
            };
            out = out.replace(&format!("{{{key}}}"), &replacement);
        }
    }
    out
}

pub(super) async fn create_template(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<TemplateCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<DocumentTemplateRow>>)> {
    require(&user, "documents.manage")?;
    let row = sqlx::query_as::<_, DocumentTemplateRow>(
        r#"INSERT INTO org.document_templates (tenant_id, name, category, body_template, created_by_user_id)
           VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (tenant_id, name)
           DO UPDATE SET category = EXCLUDED.category, body_template = EXCLUDED.body_template
           RETURNING id, name, category, body_template, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(non_empty(&body.name, "name")?)
    .bind(body.category.unwrap_or_else(|| "letter".into()))
    .bind(non_empty(&body.body_template, "body_template")?)
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_templates(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<DocumentTemplateRow>>>> {
    require(&user, "documents.view")?;
    let rows = sqlx::query_as::<_, DocumentTemplateRow>(
        r#"SELECT id, name, category, body_template, created_at
           FROM org.document_templates WHERE tenant_id = $1 ORDER BY name"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

/// Generates a real versioned document from a template in one transaction:
/// the rendered text becomes version 1 (text/plain), ready for signing.
pub(super) async fn generate_from_template(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(scanner): Extension<MalwareScanning>,
    Path(id): Path<Uuid>,
    Json(body): Json<TemplateGenerate>,
) -> Result<(StatusCode, Json<ApiResponse<DocumentRow>>), UploadError> {
    require(&user, "documents.manage")?;
    let template: Option<(String, String)> = sqlx::query_as(
        "SELECT category, body_template FROM org.document_templates WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let (category, body_template) = template.ok_or(ApiError::NotFound)?;
    let variables = body.variables.unwrap_or_else(|| serde_json::json!({}));
    let rendered = render_document_template(&body_template, &variables);
    let content = rendered.as_bytes();
    if content.len() > MAX_CONTENT_BYTES {
        return Err(ApiError::Validation(
            "generated document exceeds the upload size limit".into(),
        )
        .into());
    }
    let outcome = scan_content(&scanner, content).await?;
    let quota = document_quota_bytes(&db, user.tenant_id()).await?;
    let mut tx = db.begin().await.map_err(map_db_error)?;
    enforce_document_quota(&mut tx, user.tenant_id(), quota, content.len() as i64).await?;
    let doc_id: Uuid = sqlx::query_scalar(
        r#"INSERT INTO org.documents
           (tenant_id, name, category, mime_type, size_bytes, owner_employee_id, text_content, created_by_user_id)
           VALUES ($1,$2,$3,'text/plain',$4,$5,$6,$7) RETURNING id"#,
    )
    .bind(user.tenant_id())
    .bind(non_empty(&body.name, "name")?)
    .bind(&category)
    .bind(content.len() as i64)
    .bind(body.owner_employee_id)
    .bind(&rendered)
    .bind(user.user_id())
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let scanned_at = (outcome != ScanOutcome::NotScanned).then(Utc::now);
    sqlx::query(
        r#"INSERT INTO org.document_versions
           (tenant_id, document_id, version, content, size_bytes, change_note, created_by_user_id,
            scan_status, scan_signature, scanned_at)
           VALUES ($1,$2,1,$3,$4,'generated from template',$5,$6,$7,$8)"#,
    )
    .bind(user.tenant_id())
    .bind(doc_id)
    .bind(content)
    .bind(content.len() as i64)
    .bind(user.user_id())
    .bind(outcome.status())
    .bind(outcome.signature())
    .bind(scanned_at)
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok((
        StatusCode::CREATED,
        Json(ApiResponse::new(
            load_document(&db, user.tenant_id(), doc_id).await?,
        )),
    ))
}

#[cfg(test)]
mod template_tests {
    use super::render_document_template;

    #[test]
    fn renders_placeholders_and_keeps_unknown_visible() {
        let vars = serde_json::json!({ "name": "Ada", "days": 21 });
        assert_eq!(
            render_document_template("Dear {name}, allowance: {days} days ({missing})", &vars),
            "Dear Ada, allowance: 21 days ({missing})"
        );
    }
}

#[cfg(test)]
mod scan_gate_tests {
    use super::ensure_downloadable;

    #[test]
    fn clean_versions_always_download() {
        assert!(ensure_downloadable("clean", true).is_ok());
        assert!(ensure_downloadable("clean", false).is_ok());
    }

    #[test]
    fn unscanned_versions_are_sealed_in_production_only() {
        assert!(ensure_downloadable("unscanned", true).is_err());
        assert!(ensure_downloadable("unscanned", false).is_ok());
    }

    #[test]
    fn infected_and_unknown_states_never_download() {
        for status in ["infected", "pending", "quarantined", ""] {
            assert!(ensure_downloadable(status, true).is_err(), "{status}");
            assert!(ensure_downloadable(status, false).is_err(), "{status}");
        }
    }
}

#[cfg(test)]
mod quota_tests {
    use super::{DEFAULT_DOCUMENT_QUOTA_BYTES, effective_document_quota};

    #[test]
    fn tenant_override_wins_over_platform_and_default() {
        assert_eq!(effective_document_quota(Some("10"), Some("20")), 10);
        assert_eq!(effective_document_quota(None, Some("20")), 20);
        assert_eq!(
            effective_document_quota(None, None),
            DEFAULT_DOCUMENT_QUOTA_BYTES
        );
    }

    #[test]
    fn malformed_values_fall_through_and_zero_means_unlimited() {
        assert_eq!(effective_document_quota(Some("lots"), Some("20")), 20);
        assert_eq!(
            effective_document_quota(Some("lots"), Some("also lots")),
            DEFAULT_DOCUMENT_QUOTA_BYTES
        );
        assert_eq!(effective_document_quota(Some("0"), Some("20")), 0);
        assert_eq!(effective_document_quota(Some("-5"), None), 0);
    }
}

/// Routes extracted from the organization service during consolidation;
/// identical paths/methods/handlers, layered like the other domain routers.
/// The malware scanner comes from the environment (`CLAMAV_HOST`).
#[allow(clippy::items_after_test_module)]
pub fn routes(
    db: hrms_database::Db,
    jwt: hrms_security::JwtConfig,
    storage: DocumentStorage,
) -> axum::Router {
    routes_with_scanner(db, jwt, storage, MalwareScanning::from_env())
}

/// Same router with an explicit scanner, for callers (and tests) that decide
/// how uploads are inspected.
pub fn routes_with_scanner(
    db: hrms_database::Db,
    jwt: hrms_security::JwtConfig,
    storage: DocumentStorage,
    scanner: MalwareScanning,
) -> axum::Router {
    let pools = hrms_database::TenantPools::new(db.clone(), 5);
    axum::Router::new()
        .route(
            "/api/v1/documents",
            axum::routing::post(create_document).get(list_documents),
        )
        .route(
            "/api/v1/documents/usage",
            axum::routing::get(document_usage),
        )
        .route(
            "/api/v1/documents/signature-requests/mine",
            axum::routing::get(my_signature_requests),
        )
        .route(
            "/api/v1/documents/{id}/versions",
            axum::routing::get(list_versions).post(add_version),
        )
        .route(
            "/api/v1/documents/{id}/versions/{version}/content",
            axum::routing::get(download_version),
        )
        .route(
            "/api/v1/documents/{id}/versions/{version}/rescan",
            axum::routing::post(rescan_version),
        )
        .route(
            "/api/v1/documents/{id}/upload-url",
            axum::routing::post(create_upload_url),
        )
        .route(
            "/api/v1/documents/{id}/upload-intents",
            axum::routing::post(create_upload_intent),
        )
        .route(
            "/api/v1/documents/{id}/upload-intents/{intent_id}",
            axum::routing::get(get_upload_intent),
        )
        .route(
            "/api/v1/documents/{id}/upload-intents/{intent_id}/complete",
            axum::routing::post(complete_upload_intent),
        )
        .route(
            "/api/v1/documents/upload-intents/reconcile",
            axum::routing::post(reconcile_upload_intents),
        )
        .route(
            "/api/v1/documents/{id}/download-url",
            axum::routing::get(create_download_url),
        )
        .route(
            "/api/v1/documents/templates",
            axum::routing::get(list_templates).post(create_template),
        )
        .route(
            "/api/v1/documents/templates/{id}/generate",
            axum::routing::post(generate_from_template),
        )
        .route(
            "/api/v1/documents/{id}/signature-requests",
            axum::routing::get(list_signature_requests).post(create_signature_request),
        )
        .route(
            "/api/v1/documents/signature-requests/{id}/respond",
            axum::routing::post(respond_signature),
        )
        .layer(axum::middleware::from_fn(
            hrms_database::tenant_db_middleware,
        ))
        .layer(axum::extract::DefaultBodyLimit::max(2 * 1024 * 1024))
        .layer(axum::middleware::from_fn(hrms_common::request_log))
        .layer(axum::middleware::from_fn(hrms_common::request_timeout))
        .layer(axum::Extension(db))
        .layer(axum::Extension(jwt))
        .layer(axum::Extension(storage))
        .layer(axum::Extension(scanner))
        .layer(axum::Extension(pools))
}
