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
