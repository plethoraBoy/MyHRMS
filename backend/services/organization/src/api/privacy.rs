//! Privacy lifecycle and execution: data-subject request workflow, consent
//! records, retention configuration and the execution of both.
//!
//! This is operational tooling, not a compliance claim: executing an erasure
//! anonymizes the subject's personal data (it never deletes business rows),
//! access/export execution only records a note pointing at the data export
//! tooling, and retention is applied only to the data classes this service
//! knows how to prune. Every mutation is written to `shared.audit_logs`.

use axum::extract::{Extension, Path, Query};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, NaiveDate, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, TenantPools, map_db_error};
use hrms_security::{AuthUser, hash_password, require};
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
            "/api/v1/privacy/requests/{id}/execute",
            post(execute_request),
        )
        .route("/api/v1/privacy/retention/run", post(run_retention_now))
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
    executed_at: Option<DateTime<Utc>>,
    execution_note: Option<String>,
    erasure_targets: serde_json::Value,
}

const REQUEST_COLUMNS: &str = "id, tenant_id, request_type, subject_user_id, subject_email, \
     status, details, legal_hold, due_at, decided_by, decided_at, decision_note, created_by, \
     created_at, updated_at, executed_at, execution_note, erasure_targets";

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

// ------------------------------------------------------------- execution

/// Executes a fulfilled request exactly once. Access/export and correction
/// only record a note: the actual export/correction happens through the
/// existing tooling. Erasure anonymizes the subject's personal data in place
/// instead of deleting rows, so business records stay intact.
pub(super) async fn execute_request(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<PrivacyRequestRow>>> {
    require(&user, "privacy.manage")?;
    let mut tx = db.begin().await.map_err(map_db_error)?;
    // Lock the request so two executions cannot both anonymize the subject.
    let request = sqlx::query_as::<_, PrivacyRequestRow>(sqlx::AssertSqlSafe(format!(
        "SELECT {REQUEST_COLUMNS} FROM shared.privacy_requests \
         WHERE id = $1 AND tenant_id = $2 FOR UPDATE"
    )))
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;

    if request.legal_hold {
        return Err(ApiError::Conflict(
            "a request under legal hold cannot be executed; release the hold first".into(),
        ));
    }
    if request.status != "fulfilled" {
        return Err(ApiError::Conflict(
            "only a fulfilled request can be executed".into(),
        ));
    }
    // Idempotent replay: the first execution's stored outcome is returned
    // unchanged, with no second mutation and no second audit row.
    if request.executed_at.is_some() {
        tx.rollback().await.map_err(map_db_error)?;
        return Ok(Json(ApiResponse::with_meta(request, notice_meta())));
    }

    let (execution_note, erasure_targets) = match request.request_type.as_str() {
        "erasure" => execute_erasure(&mut tx, user.tenant_id(), &request).await?,
        "access" | "export" => (
            "Execution recorded only: assemble the subject's data with the existing tenant \
             data export tooling and deliver it out of band. This action does not generate a file."
                .to_string(),
            serde_json::json!([]),
        ),
        "correction" => (
            "Execution recorded only: apply the correction through the manual correction \
             workflow (the normal HR record update endpoints)."
                .to_string(),
            serde_json::json!([]),
        ),
        other => {
            return Err(ApiError::Validation(format!(
                "request_type {other} cannot be executed"
            )));
        }
    };

    let row = sqlx::query_as::<_, PrivacyRequestRow>(sqlx::AssertSqlSafe(format!(
        "UPDATE shared.privacy_requests \
         SET executed_at = now(), execution_note = $3, erasure_targets = $4::jsonb, \
             updated_at = now() \
         WHERE id = $1 AND tenant_id = $2 \
         RETURNING {REQUEST_COLUMNS}"
    )))
    .bind(id)
    .bind(user.tenant_id())
    .bind(&execution_note)
    .bind(&erasure_targets)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    audit_privacy(
        &mut tx,
        &user,
        "privacy.request_executed",
        id,
        serde_json::json!({
            "request_type": row.request_type,
            "targets": erasure_targets.as_array().map(Vec::len).unwrap_or(0),
        }),
    )
    .await?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(Json(ApiResponse::with_meta(row, notice_meta())))
}

fn details_uuid(details: &serde_json::Value, key: &str) -> Option<Uuid> {
    details
        .get(key)
        .and_then(serde_json::Value::as_str)
        .and_then(|value| Uuid::parse_str(value).ok())
}

/// Anonymizes the subject in place. Rows are never deleted: foreign keys from
/// payroll, leave and documents keep holding while identifying columns are
/// replaced. `emp.employees` has no email/phone columns in this schema, so the
/// contact identity is erased on `auth.users` (the login) instead.
async fn execute_erasure(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    tenant_id: Uuid,
    request: &PrivacyRequestRow,
) -> ApiResult<(String, serde_json::Value)> {
    let mut targets: Vec<serde_json::Value> = Vec::new();
    let mut user_id = request
        .subject_user_id
        .or_else(|| details_uuid(&request.details, "user_id"))
        .or_else(|| details_uuid(&request.details, "subject_user_id"));
    let mut employee_id = details_uuid(&request.details, "employee_id");

    // Resolve employee -> user and user -> employee so either identifier is
    // enough; a details id that matches no tenant row is dropped, not trusted.
    if let Some(employee) = employee_id {
        let linked: Option<Option<Uuid>> = sqlx::query_scalar(
            "SELECT user_id FROM emp.employees WHERE id = $1 AND tenant_id = $2",
        )
        .bind(employee)
        .bind(tenant_id)
        .fetch_optional(&mut **tx)
        .await
        .map_err(map_db_error)?;
        match linked {
            Some(linked) => user_id = user_id.or(linked),
            None => employee_id = None,
        }
    }
    if employee_id.is_none()
        && let Some(uid) = user_id
    {
        employee_id = sqlx::query_scalar(
            "SELECT id FROM emp.employees WHERE user_id = $1 AND tenant_id = $2",
        )
        .bind(uid)
        .bind(tenant_id)
        .fetch_optional(&mut **tx)
        .await
        .map_err(map_db_error)?;
    }
    if user_id.is_none()
        && let Some(email) = &request.subject_email
    {
        user_id = sqlx::query_scalar(
            "SELECT id FROM auth.users WHERE tenant_id = $1 AND lower(email) = lower($2)",
        )
        .bind(tenant_id)
        .bind(email)
        .fetch_optional(&mut **tx)
        .await
        .map_err(map_db_error)?;
        if employee_id.is_none()
            && let Some(uid) = user_id
        {
            employee_id = sqlx::query_scalar(
                "SELECT id FROM emp.employees WHERE user_id = $1 AND tenant_id = $2",
            )
            .bind(uid)
            .bind(tenant_id)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_db_error)?;
        }
    }

    let mut employee_rows = 0u64;
    if let Some(employee) = employee_id {
        employee_rows = sqlx::query(
            "UPDATE emp.employees \
             SET first_name = 'Erased', middle_name = 'Erased', last_name = 'Erased', \
                 date_of_birth = NULL \
             WHERE id = $1 AND tenant_id = $2",
        )
        .bind(employee)
        .bind(tenant_id)
        .execute(&mut **tx)
        .await
        .map_err(map_db_error)?
        .rows_affected();
        targets.push(serde_json::json!({
            "target": "emp.employees",
            "employee_id": employee,
            "rows": employee_rows,
            "fields": ["first_name", "middle_name", "last_name", "date_of_birth"],
        }));
    }

    let mut user_rows = 0u64;
    if let Some(uid) = user_id {
        // A hash of a random value nobody knows: the stored credential can
        // never match a login attempt.
        let unusable_hash = hash_password(&Uuid::new_v4().to_string())?;
        let erased_email = format!("erased-{uid}@invalid");
        user_rows = sqlx::query(
            r#"UPDATE auth.users
               SET email = $3, full_name = 'Erased User', status = 'suspended',
                   password_hash = $4, password_changed_at = now(),
                   failed_attempts = 0, locked_until = NULL,
                   mfa_secret = NULL, mfa_enabled = false, mfa_recovery_codes = '{}',
                   sso_subject = NULL
               WHERE id = $1 AND tenant_id = $2"#,
        )
        .bind(uid)
        .bind(tenant_id)
        .bind(&erased_email)
        .bind(&unusable_hash)
        .execute(&mut **tx)
        .await
        .map_err(map_db_error)?
        .rows_affected();
        targets.push(serde_json::json!({
            "target": "auth.users",
            "user_id": uid,
            "rows": user_rows,
            "fields": ["email", "full_name", "status", "password_hash", "mfa", "sso_subject"],
        }));

        // Open sessions are cancelled, not deleted: refresh tokens are the
        // login session, connect devices the mail/chat session, and pending
        // signature requests the open document workflow.
        let refresh_tokens = sqlx::query(
            "UPDATE auth.refresh_tokens SET revoked_at = now() \
             WHERE user_id = $1 AND revoked_at IS NULL",
        )
        .bind(uid)
        .execute(&mut **tx)
        .await
        .map_err(map_db_error)?
        .rows_affected();
        targets.push(serde_json::json!({
            "target": "auth.refresh_tokens", "user_id": uid, "revoked": refresh_tokens,
        }));

        let devices = sqlx::query(
            "UPDATE connect.devices SET status = 'revoked' \
             WHERE tenant_id = $1 AND user_id = $2 AND status = 'active'",
        )
        .bind(tenant_id)
        .bind(uid)
        .execute(&mut **tx)
        .await
        .map_err(map_db_error)?
        .rows_affected();
        targets.push(serde_json::json!({
            "target": "connect.devices", "user_id": uid, "revoked": devices,
        }));

        let signatures = sqlx::query(
            "UPDATE org.document_signature_requests SET status = 'declined' \
             WHERE tenant_id = $1 AND requested_from_user_id = $2 AND status = 'pending'",
        )
        .bind(tenant_id)
        .bind(uid)
        .execute(&mut **tx)
        .await
        .map_err(map_db_error)?
        .rows_affected();
        targets.push(serde_json::json!({
            "target": "org.document_signature_requests", "user_id": uid, "declined": signatures,
        }));
    }

    let note = if employee_rows > 0 || user_rows > 0 {
        "Erasure executed: personal data anonymized in place, login disabled and open \
         sessions cancelled. Business records were kept."
    } else {
        "Erasure executed: no matching employee or user was found in this tenant; nothing \
         was anonymized."
    };
    Ok((note.to_string(), serde_json::Value::Array(targets)))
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

// --------------------------------------------------- retention execution

/// The defined set of data classes retention may prune. Anything else is
/// skipped and reported: deleting a class nobody defined a handler for would
/// be guessing at what the data means.
const SUPPORTED_DATA_CLASSES: &[&str] = &["audit_logs", "notifications", "dead_letters"];

/// Tenant-scoped delete for one supported data class, cutoff bound as $2.
fn retention_delete(data_class: &str) -> Option<&'static str> {
    match data_class {
        "audit_logs" => {
            Some("DELETE FROM shared.audit_logs WHERE tenant_id = $1 AND created_at < $2")
        }
        "notifications" => {
            Some("DELETE FROM notify.notifications WHERE tenant_id = $1 AND created_at < $2")
        }
        "dead_letters" => {
            Some("DELETE FROM notify.dead_letters WHERE tenant_id = $1 AND created_at < $2")
        }
        _ => None,
    }
}

#[derive(Serialize, FromRow)]
pub(super) struct RetentionRunRow {
    id: Uuid,
    tenant_id: Uuid,
    data_class: String,
    period_start: NaiveDate,
    rows_affected: i64,
    status: String,
    error: Option<String>,
    created_at: DateTime<Utc>,
}

const RETENTION_RUN_COLUMNS: &str =
    "id, tenant_id, data_class, period_start, rows_affected, status, error, created_at";

/// Effective policy per data class: the tenant override wins over the
/// platform default (tenant_id NULL).
const EFFECTIVE_POLICIES: &str = "SELECT DISTINCT ON (data_class) data_class, retain_days \
     FROM shared.retention_policies \
     WHERE tenant_id = $1 OR tenant_id IS NULL \
     ORDER BY data_class, tenant_id NULLS LAST";

pub(super) async fn run_retention_now(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<RetentionRunRow>>>> {
    require(&user, "privacy.manage")?;
    let runs = run_retention(&db, user.tenant_id(), Some(user.user_id())).await?;
    Ok(Json(ApiResponse::with_meta(runs, notice_meta())))
}

/// Applies every configured policy once per tenant, class and UTC day. The
/// ledger's unique key makes a repeated call (API or worker) replay the
/// recorded outcome instead of deleting again, and each executed class is
/// audited in the same transaction as its delete.
pub async fn run_retention(
    db: &Db,
    tenant_id: Uuid,
    actor: Option<Uuid>,
) -> ApiResult<Vec<RetentionRunRow>> {
    let policies: Vec<(String, i32)> = sqlx::query_as(EFFECTIVE_POLICIES)
        .bind(tenant_id)
        .fetch_all(db)
        .await
        .map_err(map_db_error)?;
    let period_start = Utc::now().date_naive();
    let mut runs = Vec::with_capacity(policies.len());
    for (data_class, retain_days) in policies {
        let mut tx = db.begin().await.map_err(map_db_error)?;
        let run_id: Option<Uuid> = sqlx::query_scalar(
            "INSERT INTO shared.retention_runs (tenant_id, data_class, period_start, status) \
             VALUES ($1, $2, $3, 'running') \
             ON CONFLICT (tenant_id, data_class, period_start) DO NOTHING \
             RETURNING id",
        )
        .bind(tenant_id)
        .bind(&data_class)
        .bind(period_start)
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_db_error)?;
        let Some(run_id) = run_id else {
            // Already executed today: replay the recorded outcome.
            let existing = sqlx::query_as::<_, RetentionRunRow>(sqlx::AssertSqlSafe(format!(
                "SELECT {RETENTION_RUN_COLUMNS} FROM shared.retention_runs \
                 WHERE tenant_id = $1 AND data_class = $2 AND period_start = $3"
            )))
            .bind(tenant_id)
            .bind(&data_class)
            .bind(period_start)
            .fetch_one(&mut *tx)
            .await
            .map_err(map_db_error)?;
            tx.rollback().await.map_err(map_db_error)?;
            runs.push(existing);
            continue;
        };

        // The delete runs inside a savepoint so a failure is recorded in the
        // ledger instead of aborting it: the run row and its audit entry still
        // commit, and the error stays visible to the operator.
        let (status, rows_affected, error) = match retention_delete(&data_class) {
            Some(statement) => {
                sqlx::query("SAVEPOINT retention_delete")
                    .execute(&mut *tx)
                    .await
                    .map_err(map_db_error)?;
                let cutoff = Utc::now() - chrono::Duration::days(i64::from(retain_days));
                match sqlx::query(statement)
                    .bind(tenant_id)
                    .bind(cutoff)
                    .execute(&mut *tx)
                    .await
                {
                    Ok(done) => {
                        sqlx::query("RELEASE SAVEPOINT retention_delete")
                            .execute(&mut *tx)
                            .await
                            .map_err(map_db_error)?;
                        ("succeeded", done.rows_affected() as i64, None)
                    }
                    Err(failure) => {
                        sqlx::query("ROLLBACK TO SAVEPOINT retention_delete")
                            .execute(&mut *tx)
                            .await
                            .map_err(map_db_error)?;
                        (
                            "failed",
                            0,
                            Some(format!("retention delete failed: {failure}")),
                        )
                    }
                }
            }
            // Never guess what an unknown class means: record it as skipped.
            None => (
                "skipped",
                0,
                Some(format!(
                    "unknown data class {data_class:?}; supported: {}",
                    SUPPORTED_DATA_CLASSES.join(", ")
                )),
            ),
        };
        sqlx::query(
            "UPDATE shared.retention_runs \
             SET status = $2, rows_affected = $3, error = $4 WHERE id = $1",
        )
        .bind(run_id)
        .bind(status)
        .bind(rows_affected)
        .bind(&error)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
        sqlx::query(
            "INSERT INTO shared.audit_logs \
                 (tenant_id, actor_id, action, entity_type, entity_id, metadata) \
             VALUES ($1, $2, 'privacy.retention_run', 'privacy', $3, $4::jsonb)",
        )
        .bind(tenant_id)
        .bind(actor)
        .bind(run_id)
        .bind(serde_json::json!({
            "data_class": data_class,
            "period_start": period_start.to_string(),
            "rows_affected": rows_affected,
            "status": status,
        }))
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
        let row = sqlx::query_as::<_, RetentionRunRow>(sqlx::AssertSqlSafe(format!(
            "SELECT {RETENTION_RUN_COLUMNS} FROM shared.retention_runs WHERE id = $1"
        )))
        .bind(run_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(map_db_error)?;
        tx.commit().await.map_err(map_db_error)?;
        runs.push(row);
    }
    Ok(runs)
}

/// Background pass spawned from main: applies retention in every active
/// tenant's database. Overlap with an API-triggered run is safe because the
/// ledger's unique key lets each (tenant, class, day) execute only once.
pub async fn retention_tick(master: &Db, pools: &TenantPools) {
    let tenants: Vec<Uuid> =
        match sqlx::query_scalar("SELECT id FROM org.tenants WHERE status = 'active'")
            .fetch_all(master)
            .await
        {
            Ok(tenants) => tenants,
            Err(error) => {
                tracing::warn!(%error, "retention pass: cannot list tenants");
                return;
            }
        };
    for tenant_id in tenants {
        match pools.pool_for(tenant_id).await {
            Ok(pool) => {
                if let Err(error) = run_retention(&pool, tenant_id, None).await {
                    tracing::warn!(%tenant_id, %error, "retention pass failed; will retry");
                }
            }
            Err(error) => {
                tracing::debug!(%tenant_id, %error, "retention pass: tenant database unavailable")
            }
        }
    }
}
