//! Privacy lifecycle foundation: data-subject request workflow, consent
//! records and retention configuration.
//!
//! This is operational tooling, not a compliance claim: fulfilling a request
//! records a decision, it does not automatically erase or export data, and
//! the retention values are configuration that an operator must apply.
//! Every mutation is written to `shared.audit_logs` in the same transaction.

use axum::extract::{Extension, Path, Query};
use axum::routing::get;
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

const REQUEST_TYPES: &[&str] = &["access", "correction", "erasure", "export"];
const REQUEST_STATUSES: &[&str] = &[
    "received",
    "in_review",
    "fulfilled",
    "rejected",
    "cancelled",
];

/// Attached to every privacy response: the workflows are tooling, not a legal
/// compliance certification.
const PRIVACY_NOTICE: &str = "Privacy workflows are operational tooling, not a legal compliance \
certification. Validate request handling, consent and retention settings with qualified \
data-protection experts.";

fn notice_meta() -> serde_json::Value {
    serde_json::json!({ "notice": PRIVACY_NOTICE })
}

pub(super) fn routes() -> Router {
    Router::new()
        .route(
            "/api/v1/privacy/requests",
            get(list_requests).post(create_request),
        )
        .route(
            "/api/v1/privacy/requests/{id}",
            get(get_request).patch(update_request),
        )
        .route(
            "/api/v1/privacy/consents",
            get(list_consents).put(upsert_consent),
        )
        .route(
            "/api/v1/privacy/retention-policies",
            get(list_retention_policies).put(upsert_retention_policy),
        )
}

/// The shared tenant entitlement gate maps API paths to product modules by
/// path segment, and that map lives outside this service. Privacy endpoints
/// are served by the organization deployable and belong to the organization
/// module, so the gate is shown the equivalent organization path while the
/// public contract stays `/api/v1/privacy/*`. Routing has already selected
/// the endpoint here; only the URI read by the inner tenant middleware is
/// adjusted, never the matched route or its path parameters.
pub(super) async fn privacy_entitlement_alias(
    mut request: axum::extract::Request,
    next: axum::middleware::Next,
) -> axum::response::Response {
    let path = request.uri().path().to_owned();
    if let Some(rest) = path.strip_prefix("/api/v1/privacy") {
        let aliased = match request.uri().query() {
            Some(query) => format!("/api/v1/organization/privacy{rest}?{query}"),
            None => format!("/api/v1/organization/privacy{rest}"),
        };
        if let Ok(path_and_query) = aliased.parse() {
            let mut parts = request.uri().clone().into_parts();
            parts.path_and_query = Some(path_and_query);
            if let Ok(uri) = axum::http::Uri::from_parts(parts) {
                *request.uri_mut() = uri;
            }
        }
    }
    next.run(request).await
}

/// One audit row per mutation, in the caller's transaction so the change and
/// its audit trail commit (or roll back) together.
async fn audit_privacy(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    user: &AuthUser,
    action: &str,
    entity_id: Uuid,
    metadata: serde_json::Value,
) -> ApiResult<()> {
    sqlx::query(
        r#"INSERT INTO shared.audit_logs
               (tenant_id, actor_id, action, entity_type, entity_id, metadata)
           VALUES ($1, $2, $3, 'privacy', $4, $5::jsonb)"#,
    )
    .bind(user.tenant_id())
    .bind(user.user_id())
    .bind(action)
    .bind(entity_id)
    .bind(metadata)
    .execute(&mut **tx)
    .await
    .map_err(map_db_error)?;
    Ok(())
}

// ------------------------------------------------------------- requests

#[derive(Serialize, FromRow)]
pub(super) struct PrivacyRequestRow {
    id: Uuid,
    tenant_id: Uuid,
    request_type: String,
    subject_user_id: Option<Uuid>,
    subject_email: Option<String>,
    status: String,
    details: serde_json::Value,
    legal_hold: bool,
    due_at: Option<DateTime<Utc>>,
    decided_by: Option<Uuid>,
    decided_at: Option<DateTime<Utc>>,
    decision_note: Option<String>,
    created_by: Option<Uuid>,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

const REQUEST_COLUMNS: &str = "id, tenant_id, request_type, subject_user_id, subject_email, \
     status, details, legal_hold, due_at, decided_by, decided_at, decision_note, created_by, \
     created_at, updated_at";

#[derive(Debug, Deserialize)]
pub(super) struct RequestFilters {
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    request_type: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct CreateRequest {
    request_type: String,
    #[serde(default)]
    subject_user_id: Option<Uuid>,
    #[serde(default)]
    subject_email: Option<String>,
    #[serde(default)]
    details: serde_json::Value,
    #[serde(default)]
    due_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Deserialize)]
pub(super) struct UpdateRequest {
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    legal_hold: Option<bool>,
    #[serde(default)]
    decision_note: Option<String>,
}

fn valid_email(email: &str) -> bool {
    email.len() <= 254 && email.contains('@') && !email.starts_with('@') && !email.ends_with('@')
}

pub(super) async fn list_requests(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(filters): Query<RequestFilters>,
) -> ApiResult<Json<ApiResponse<Vec<PrivacyRequestRow>>>> {
    require(&user, "privacy.manage")?;
    if let Some(status) = &filters.status
        && !REQUEST_STATUSES.contains(&status.as_str())
    {
        return Err(ApiError::Validation("invalid status filter".into()));
    }
    if let Some(request_type) = &filters.request_type
        && !REQUEST_TYPES.contains(&request_type.as_str())
    {
        return Err(ApiError::Validation("invalid request_type filter".into()));
    }
    let rows = sqlx::query_as::<_, PrivacyRequestRow>(sqlx::AssertSqlSafe(format!(
        "SELECT {REQUEST_COLUMNS} FROM shared.privacy_requests \
         WHERE tenant_id = $1 \
           AND ($2::text IS NULL OR status = $2) \
           AND ($3::text IS NULL OR request_type = $3) \
         ORDER BY created_at DESC LIMIT 200"
    )))
    .bind(user.tenant_id())
    .bind(&filters.status)
    .bind(&filters.request_type)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::with_meta(rows, notice_meta())))
}

pub(super) async fn create_request(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateRequest>,
) -> ApiResult<(axum::http::StatusCode, Json<ApiResponse<PrivacyRequestRow>>)> {
    require(&user, "privacy.manage")?;
    let request_type = body.request_type.trim().to_lowercase();
    if !REQUEST_TYPES.contains(&request_type.as_str()) {
        return Err(ApiError::Validation(
            "request_type must be access, correction, erasure or export".into(),
        ));
    }
    let subject_email = body
        .subject_email
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_lowercase);
    if let Some(email) = &subject_email
        && !valid_email(email)
    {
        return Err(ApiError::Validation(
            "a valid subject_email is required".into(),
        ));
    }
    if body.subject_user_id.is_none() && subject_email.is_none() {
        return Err(ApiError::Validation(
            "subject_user_id or subject_email is required".into(),
        ));
    }
    let details = if body.details.is_null() {
        serde_json::json!({})
    } else {
        body.details
    };
    if !details.is_object() {
        return Err(ApiError::Validation("details must be a JSON object".into()));
    }
    if details.to_string().len() > 20_000 {
        return Err(ApiError::Validation("details is too large".into()));
    }

    let mut tx = db.begin().await.map_err(map_db_error)?;
    let row = sqlx::query_as::<_, PrivacyRequestRow>(sqlx::AssertSqlSafe(format!(
        "INSERT INTO shared.privacy_requests \
             (tenant_id, request_type, subject_user_id, subject_email, details, due_at, created_by) \
         VALUES ($1, $2, $3, $4, $5, $6, $7) \
         RETURNING {REQUEST_COLUMNS}"
    )))
    .bind(user.tenant_id())
    .bind(&request_type)
    .bind(body.subject_user_id)
    .bind(&subject_email)
    .bind(&details)
    .bind(body.due_at)
    .bind(user.user_id())
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    audit_privacy(
        &mut tx,
        &user,
        "privacy.request_created",
        row.id,
        serde_json::json!({
            "request_type": request_type,
            "subject_user_id": body.subject_user_id,
            "has_subject_email": subject_email.is_some(),
        }),
    )
    .await?;
    tx.commit().await.map_err(map_db_error)?;
    Ok((
        axum::http::StatusCode::CREATED,
        Json(ApiResponse::with_meta(row, notice_meta())),
    ))
}

pub(super) async fn get_request(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<PrivacyRequestRow>>> {
    require(&user, "privacy.manage")?;
    let row = sqlx::query_as::<_, PrivacyRequestRow>(sqlx::AssertSqlSafe(format!(
        "SELECT {REQUEST_COLUMNS} FROM shared.privacy_requests WHERE id = $1 AND tenant_id = $2"
    )))
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::with_meta(row, notice_meta())))
}

pub(super) async fn update_request(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<UpdateRequest>,
) -> ApiResult<Json<ApiResponse<PrivacyRequestRow>>> {
    require(&user, "privacy.manage")?;
    if body.status.is_none() && body.legal_hold.is_none() && body.decision_note.is_none() {
        return Err(ApiError::Validation("nothing to update".into()));
    }
    if let Some(status) = &body.status
        && !REQUEST_STATUSES.contains(&status.as_str())
    {
        return Err(ApiError::Validation(
            "status must be received, in_review, fulfilled, rejected or cancelled".into(),
        ));
    }
    let decision_note = body
        .decision_note
        .as_deref()
        .map(str::trim)
        .map(str::to_owned);
    if let Some(note) = &decision_note
        && note.len() > 2000
    {
        return Err(ApiError::Validation(
            "decision_note must be at most 2000 characters".into(),
        ));
    }

    let mut tx = db.begin().await.map_err(map_db_error)?;
    // Lock the row so a concurrent legal-hold toggle cannot race the fulfilment check.
    let current: Option<(String, bool)> = sqlx::query_as(
        "SELECT status, legal_hold FROM shared.privacy_requests \
         WHERE id = $1 AND tenant_id = $2 FOR UPDATE",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let (previous_status, legal_hold) = current.ok_or(ApiError::NotFound)?;

    let fulfilling = body.status.as_deref() == Some("fulfilled");
    // Evaluate the hold as it will be after this patch: a request that
    // releases the hold and fulfils in one call is allowed; one that stays
    // (or becomes) under hold cannot be fulfilled.
    let effective_hold = body.legal_hold.unwrap_or(legal_hold);
    if fulfilling && effective_hold {
        return Err(ApiError::Conflict(
            "a request under legal hold cannot be fulfilled; release the hold first".into(),
        ));
    }
    let decided = fulfilling || body.status.as_deref() == Some("rejected");
    let row = sqlx::query_as::<_, PrivacyRequestRow>(sqlx::AssertSqlSafe(format!(
        "UPDATE shared.privacy_requests \
         SET status = COALESCE($3, status), \
             legal_hold = COALESCE($4, legal_hold), \
             decision_note = COALESCE($5, decision_note), \
             decided_by = CASE WHEN $6 THEN $7 ELSE decided_by END, \
             decided_at = CASE WHEN $6 THEN now() ELSE decided_at END, \
             updated_at = now() \
         WHERE id = $1 AND tenant_id = $2 \
         RETURNING {REQUEST_COLUMNS}"
    )))
    .bind(id)
    .bind(user.tenant_id())
    .bind(&body.status)
    .bind(body.legal_hold)
    .bind(&decision_note)
    .bind(decided)
    .bind(user.user_id())
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    audit_privacy(
        &mut tx,
        &user,
        "privacy.request_updated",
        id,
        serde_json::json!({
            "from_status": previous_status,
            "to_status": row.status,
            "legal_hold": row.legal_hold,
            "decision_note_changed": decision_note.is_some(),
        }),
    )
    .await?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(Json(ApiResponse::with_meta(row, notice_meta())))
}

// -------------------------------------------------------------- consents

#[derive(Serialize, FromRow)]
pub(super) struct ConsentRow {
    id: Uuid,
    tenant_id: Uuid,
    user_id: Uuid,
    purpose: String,
    granted: bool,
    policy_version: String,
    recorded_at: DateTime<Utc>,
}

const CONSENT_COLUMNS: &str =
    "id, tenant_id, user_id, purpose, granted, policy_version, recorded_at";

#[derive(Debug, Deserialize)]
pub(super) struct ConsentBody {
    purpose: String,
    granted: bool,
    policy_version: String,
}

/// Self-service: every signed-in user sees only their own consent decisions.
pub(super) async fn list_consents(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<ConsentRow>>>> {
    let rows = sqlx::query_as::<_, ConsentRow>(sqlx::AssertSqlSafe(format!(
        "SELECT {CONSENT_COLUMNS} FROM shared.consent_records \
         WHERE tenant_id = $1 AND user_id = $2 ORDER BY purpose"
    )))
    .bind(user.tenant_id())
    .bind(user.user_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::with_meta(rows, notice_meta())))
}

/// Self-service upsert: one current decision per (tenant, user, purpose).
pub(super) async fn upsert_consent(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<ConsentBody>,
) -> ApiResult<Json<ApiResponse<ConsentRow>>> {
    let purpose = non_empty(&body.purpose, "purpose")?.trim().to_lowercase();
    if purpose.len() > 100 {
        return Err(ApiError::Validation(
            "purpose must be at most 100 characters".into(),
        ));
    }
    let policy_version = non_empty(&body.policy_version, "policy_version")?
        .trim()
        .to_owned();
    if policy_version.len() > 64 {
        return Err(ApiError::Validation(
            "policy_version must be at most 64 characters".into(),
        ));
    }
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let row = sqlx::query_as::<_, ConsentRow>(sqlx::AssertSqlSafe(format!(
        "INSERT INTO shared.consent_records \
             (tenant_id, user_id, purpose, granted, policy_version, recorded_at) \
         VALUES ($1, $2, $3, $4, $5, now()) \
         ON CONFLICT (tenant_id, user_id, purpose) DO UPDATE \
         SET granted = EXCLUDED.granted, \
             policy_version = EXCLUDED.policy_version, \
             recorded_at = now() \
         RETURNING {CONSENT_COLUMNS}"
    )))
    .bind(user.tenant_id())
    .bind(user.user_id())
    .bind(&purpose)
    .bind(body.granted)
    .bind(&policy_version)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    audit_privacy(
        &mut tx,
        &user,
        "privacy.consent_recorded",
        row.id,
        serde_json::json!({
            "purpose": purpose,
            "granted": body.granted,
            "policy_version": policy_version,
        }),
    )
    .await?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(Json(ApiResponse::with_meta(row, notice_meta())))
}

// ------------------------------------------------------------- retention

#[derive(Serialize, FromRow)]
pub(super) struct RetentionPolicyRow {
    id: Uuid,
    tenant_id: Option<Uuid>,
    data_class: String,
    retain_days: i32,
    legal_basis: Option<String>,
    updated_at: DateTime<Utc>,
}

const RETENTION_COLUMNS: &str = "id, tenant_id, data_class, retain_days, legal_basis, updated_at";

#[derive(Debug, Deserialize)]
pub(super) struct RetentionBody {
    data_class: String,
    retain_days: i32,
    #[serde(default)]
    legal_basis: Option<String>,
}

fn valid_data_class(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 100
        && value
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '_' | '.' | '-'))
}

/// Tenant rows plus the platform defaults (tenant_id NULL) they override.
pub(super) async fn list_retention_policies(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<RetentionPolicyRow>>>> {
    require(&user, "privacy.manage")?;
    let rows = sqlx::query_as::<_, RetentionPolicyRow>(sqlx::AssertSqlSafe(format!(
        "SELECT {RETENTION_COLUMNS} FROM shared.retention_policies \
         WHERE tenant_id = $1 OR tenant_id IS NULL \
         ORDER BY data_class, tenant_id NULLS LAST"
    )))
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::with_meta(rows, notice_meta())))
}

/// Upserts the caller tenant's override for one data class. Platform-wide
/// defaults (tenant_id NULL) are never writable from a tenant request.
pub(super) async fn upsert_retention_policy(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<RetentionBody>,
) -> ApiResult<Json<ApiResponse<RetentionPolicyRow>>> {
    require(&user, "privacy.manage")?;
    let data_class = non_empty(&body.data_class, "data_class")?
        .trim()
        .to_lowercase();
    if !valid_data_class(&data_class) {
        return Err(ApiError::Validation(
            "data_class must be 1-100 lowercase letters, digits, '_', '.' or '-'".into(),
        ));
    }
    if !(1..=36_500).contains(&body.retain_days) {
        return Err(ApiError::Validation(
            "retain_days must be between 1 and 36500".into(),
        ));
    }
    let legal_basis = body
        .legal_basis
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned);
    if let Some(basis) = &legal_basis
        && basis.len() > 500
    {
        return Err(ApiError::Validation(
            "legal_basis must be at most 500 characters".into(),
        ));
    }
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let row = sqlx::query_as::<_, RetentionPolicyRow>(sqlx::AssertSqlSafe(format!(
        "INSERT INTO shared.retention_policies \
             (tenant_id, data_class, retain_days, legal_basis, updated_at) \
         VALUES ($1, $2, $3, $4, now()) \
         ON CONFLICT (tenant_id, data_class) DO UPDATE \
         SET retain_days = EXCLUDED.retain_days, \
             legal_basis = EXCLUDED.legal_basis, \
             updated_at = now() \
         RETURNING {RETENTION_COLUMNS}"
    )))
    .bind(user.tenant_id())
    .bind(&data_class)
    .bind(body.retain_days)
    .bind(&legal_basis)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    audit_privacy(
        &mut tx,
        &user,
        "privacy.retention_policy_updated",
        row.id,
        serde_json::json!({
            "data_class": data_class,
            "retain_days": body.retain_days,
            "has_legal_basis": legal_basis.is_some(),
        }),
    )
    .await?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(Json(ApiResponse::with_meta(row, notice_meta())))
}
