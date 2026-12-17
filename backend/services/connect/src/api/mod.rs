mod health;

use std::collections::{HashMap, HashSet};

use axum::Json;
use axum::Router;
use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use axum::routing::{delete, get, post};
use chrono::{DateTime, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, JwtConfig, require};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use sqlx::types::Json as SqlxJson;
use uuid::Uuid;

const ENVELOPE_ALG: &str = "RSA-OAEP-256+AES-256-GCM";
const MAX_MEMBERS: usize = 50;
const MAX_MESSAGE_CIPHERTEXT: usize = 300_000;
const MAX_ATTACHMENT_BYTES: i64 = 512 * 1024;
const MAX_ATTACHMENT_CIPHERTEXT: usize = 750_000;

pub fn domain_router(db: Db, jwt: JwtConfig, _internal_token: String) -> Router {
    let pools = hrms_database::TenantPools::new(db.clone(), 5);
    Router::new()
        .route("/api/v1/connect/openapi.json", get(health::openapi_docs))
        .route("/api/v1/connect/devices", post(register_device))
        .route("/api/v1/connect/devices/me", get(list_my_devices))
        .route("/api/v1/connect/devices/{id}", delete(revoke_device))
        .route("/api/v1/connect/directory", get(directory))
        .route("/api/v1/connect/users/{user_id}/devices", get(user_devices))
        .route(
            "/api/v1/connect/conversations",
            post(create_conversation).get(list_conversations),
        )
        .route(
            "/api/v1/connect/conversations/{id}",
            get(get_conversation).patch(rename_conversation),
        )
        .route(
            "/api/v1/connect/conversations/{id}/members",
            post(add_members),
        )
        .route(
            "/api/v1/connect/conversations/{id}/members/{user_id}",
            delete(remove_member).patch(set_member_role),
        )
        .route(
            "/api/v1/connect/conversations/{id}/messages",
            post(send_message).get(list_messages),
        )
        .route(
            "/api/v1/connect/conversations/{id}/attachments",
            post(send_attachment).get(list_attachments),
        )
        .route(
            "/api/v1/connect/attachments/{id}/content",
            get(attachment_content),
        )
        .route("/api/v1/connect/meeting-status", get(meeting_status))
        .layer(axum::middleware::from_fn(
            hrms_database::tenant_db_middleware,
        ))
        .layer(axum::extract::DefaultBodyLimit::max(2 * 1024 * 1024))
        .layer(axum::middleware::from_fn(hrms_common::request_log))
        .layer(axum::middleware::from_fn(hrms_common::request_timeout))
        .layer(Extension(db))
        .layer(Extension(jwt))
        .layer(Extension(pools))
}

// ---------- rows & payloads ----------

#[derive(Debug, Serialize, FromRow)]
struct DeviceRow {
    id: Uuid,
    user_id: Uuid,
    device_name: String,
    public_key_jwk: SqlxJson<serde_json::Value>,
    fingerprint: String,
    status: String,
    created_at: DateTime<Utc>,
    last_seen_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
struct DeviceCreate {
    device_name: Option<String>,
    public_key_jwk: serde_json::Value,
    fingerprint: String,
}

#[derive(Debug, Serialize, FromRow)]
struct DirectoryRow {
    user_id: Uuid,
    employee_id: Option<Uuid>,
    name: String,
    has_device: bool,
}

#[derive(Debug, Serialize, FromRow)]
struct ConversationRow {
    id: Uuid,
    kind: String,
    name: Option<String>,
    created_by: Uuid,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
    members: SqlxJson<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
struct ConversationCreate {
    kind: String,
    other_user_id: Option<Uuid>,
    member_user_ids: Option<Vec<Uuid>>,
    name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ConversationUpdate {
    name: String,
}

#[derive(Debug, Deserialize)]
struct MembersAdd {
    user_ids: Vec<Uuid>,
}

#[derive(Debug, Deserialize)]
struct MemberRoleUpdate {
    role: String,
}

#[derive(Debug, Serialize, FromRow)]
struct MessageRow {
    id: Uuid,
    conversation_id: Uuid,
    sender_user_id: Uuid,
    kind: String,
    envelope: SqlxJson<serde_json::Value>,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
struct MessageCreate {
    kind: Option<String>,
    envelope: serde_json::Value,
}

#[derive(Debug, Serialize, FromRow)]
struct AttachmentRow {
    id: Uuid,
    conversation_id: Uuid,
    message_id: Option<Uuid>,
    sender_user_id: Uuid,
    envelope: SqlxJson<serde_json::Value>,
    size_bytes: i64,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
struct AttachmentCreate {
    envelope: serde_json::Value,
    size_bytes: i64,
}

#[derive(Debug, Deserialize)]
struct MessageQuery {
    limit: Option<i64>,
}

// ---------- envelope validation ----------

fn b64_shape_ok(s: &str, min: usize, max: usize) -> bool {
    (min..=max).contains(&s.len())
        && s.len() % 4 != 1
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'=' | b'-' | b'_'))
}

fn str_field<'a>(env: &'a serde_json::Value, key: &str) -> ApiResult<&'a str> {
    env.get(key)
        .and_then(|v| v.as_str())
        .ok_or_else(|| ApiError::Validation(format!("envelope.{key} is required")))
}

/// Validate the pinned v1 envelope shape and wrapped-key coverage without
/// seeing plaintext: every active member must have a wrap on one of their
/// active devices, and nobody outside the conversation may be wrapped.
fn validate_envelope(
    env: &serde_json::Value,
    max_ciphertext: usize,
    require_meta: bool,
    active_members: &HashSet<Uuid>,
    active_devices: &HashMap<Uuid, Uuid>,
) -> ApiResult<()> {
    let bad = |m: &str| ApiError::Validation(format!("invalid envelope: {m}"));
    if env.get("v").and_then(|v| v.as_u64()) != Some(1) {
        return Err(bad("unsupported version"));
    }
    if env.get("alg").and_then(|v| v.as_str()) != Some(ENVELOPE_ALG) {
        return Err(bad("unsupported algorithm"));
    }
    if !b64_shape_ok(str_field(env, "nonce_b64")?, 16, 16) {
        return Err(bad("nonce_b64 must be a 12-byte nonce"));
    }
    if !b64_shape_ok(str_field(env, "ciphertext_b64")?, 4, max_ciphertext) {
        return Err(bad("ciphertext_b64 empty or too large"));
    }
    if require_meta {
        if !b64_shape_ok(str_field(env, "meta_nonce_b64")?, 16, 16) {
            return Err(bad("meta_nonce_b64 must be a 12-byte nonce"));
        }
        if !b64_shape_ok(str_field(env, "meta_ciphertext_b64")?, 4, 4096) {
            return Err(bad("meta_ciphertext_b64 empty or too large"));
        }
    }
    let wrapped = env
        .get("wrapped_keys")
        .and_then(|v| v.as_array())
        .ok_or_else(|| bad("wrapped_keys is required"))?;
    if wrapped.is_empty() || wrapped.len() > active_members.len() * 4 {
        return Err(bad("wrapped_keys count out of range"));
    }
    let mut covered: HashSet<Uuid> = HashSet::new();
    for entry in wrapped {
        let user_id: Uuid = entry
            .get("user_id")
            .and_then(|v| v.as_str())
            .and_then(|s| s.parse().ok())
            .ok_or_else(|| bad("wrapped_keys[].user_id invalid"))?;
        let device_id: Uuid = entry
            .get("device_id")
            .and_then(|v| v.as_str())
            .and_then(|s| s.parse().ok())
            .ok_or_else(|| bad("wrapped_keys[].device_id invalid"))?;
        if !b64_shape_ok(
            entry
                .get("wrapped_dek_b64")
                .and_then(|v| v.as_str())
                .unwrap_or_default(),
            400,
            600,
        ) {
            return Err(bad("wrapped_dek_b64 must wrap one RSA-3072 key"));
        }
        if !active_members.contains(&user_id) {
            return Err(bad("wrapped key for a non-member"));
        }
        if active_devices.get(&device_id) != Some(&user_id) {
            return Err(bad("wrapped key on an inactive or foreign device"));
        }
        covered.insert(user_id);
    }
    if covered != *active_members {
        return Err(bad("every active member must receive a wrapped key"));
    }
    Ok(())
}

// ---------- helpers ----------

async fn require_member(db: &Db, user: &AuthUser, conversation_id: Uuid) -> ApiResult<()> {
    let ok: bool = sqlx::query_scalar(
        r#"SELECT EXISTS (
             SELECT 1 FROM connect.conversations c
             JOIN connect.conversation_members m ON m.conversation_id = c.id
            WHERE c.id = $1 AND c.tenant_id = $2 AND m.user_id = $3)"#,
    )
    .bind(conversation_id)
    .bind(user.tenant_id())
    .bind(user.user_id())
    .fetch_one(db)
    .await
    .map_err(map_db_error)?;
    if !ok {
        return Err(ApiError::NotFound);
    }
    Ok(())
}

async fn active_members(db: &Db, tenant: Uuid, conversation_id: Uuid) -> ApiResult<HashSet<Uuid>> {
    let rows: Vec<Uuid> = sqlx::query_scalar(
        "SELECT user_id FROM connect.conversation_members \
         WHERE tenant_id = $1 AND conversation_id = $2",
    )
    .bind(tenant)
    .bind(conversation_id)
    .fetch_all(db)
    .await
    .map_err(map_db_error)?;
    Ok(rows.into_iter().collect())
}

async fn active_devices(
    db: &Db,
    tenant: Uuid,
    members: &HashSet<Uuid>,
) -> ApiResult<HashMap<Uuid, Uuid>> {
    let ids: Vec<Uuid> = members.iter().copied().collect();
    let rows: Vec<(Uuid, Uuid)> = sqlx::query_as(
        "SELECT id, user_id FROM connect.devices \
         WHERE tenant_id = $1 AND status = 'active' AND user_id = ANY($2)",
    )
    .bind(tenant)
    .bind(&ids)
    .fetch_all(db)
    .await
    .map_err(map_db_error)?;
    Ok(rows.into_iter().collect())
}

async fn validate_envelope_for(
    db: &Db,
    user: &AuthUser,
    conv: Uuid,
    env: &serde_json::Value,
    max_ct: usize,
    require_meta: bool,
) -> ApiResult<()> {
    let members = active_members(db, user.tenant_id(), conv).await?;
    let devices = active_devices(db, user.tenant_id(), &members).await?;
    validate_envelope(env, max_ct, require_meta, &members, &devices)
}

const CONVERSATION_SELECT: &str = r#"SELECT c.id, c.kind, c.name, c.created_by, c.created_at, c.updated_at,
       COALESCE((
         SELECT jsonb_agg(jsonb_build_object(
             'user_id', m.user_id,
             'name', COALESCE(NULLIF(trim(e.first_name || ' ' || e.last_name), ''),
                             NULLIF(trim(u.full_name), ''), u.email, 'Team member'),
             'role', m.role) ORDER BY m.joined_at)
         FROM connect.conversation_members m
         LEFT JOIN emp.employees e ON e.user_id = m.user_id AND e.tenant_id = m.tenant_id
         LEFT JOIN auth.users u ON u.id = m.user_id AND u.tenant_id = m.tenant_id
         WHERE m.conversation_id = c.id), '[]'::jsonb) AS members
FROM connect.conversations c"#;

// ---------- devices ----------

async fn register_device(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<DeviceCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<DeviceRow>>)> {
    require(&user, "connect.use")?;
    let fingerprint = non_empty(&body.fingerprint, "fingerprint")?;
    if fingerprint.len() > 128 {
        return Err(ApiError::Validation("fingerprint too long".into()));
    }
    let jwk = &body.public_key_jwk;
    let n = jwk.get("n").and_then(|v| v.as_str()).unwrap_or_default();
    if jwk.get("kty").and_then(|v| v.as_str()) != Some("RSA")
        || jwk.get("e").and_then(|v| v.as_str()).is_none()
        || n.len() < 400
    {
        return Err(ApiError::Validation(
            "public_key_jwk must be an RSA public key of at least 3072 bits".into(),
        ));
    }
    let name = body
        .device_name
        .clone()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Web browser".into());
    let row = sqlx::query_as::<_, DeviceRow>(
        r#"INSERT INTO connect.devices (tenant_id, user_id, device_name, public_key_jwk, fingerprint)
           VALUES ($1,$2,$3,$4,$5)
           RETURNING id, user_id, device_name, public_key_jwk, fingerprint, status, created_at, last_seen_at"#,
    )
    .bind(user.tenant_id())
    .bind(user.user_id())
    .bind(name)
    .bind(SqlxJson(body.public_key_jwk.clone()))
    .bind(fingerprint)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

const DEVICE_SELECT: &str = "SELECT id, user_id, device_name, public_key_jwk, fingerprint, status, created_at, last_seen_at FROM connect.devices";

async fn list_my_devices(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<DeviceRow>>>> {
    require(&user, "connect.use")?;
    sqlx::query("UPDATE connect.devices SET last_seen_at = now() WHERE tenant_id = $1 AND user_id = $2 AND status = 'active'")
        .bind(user.tenant_id())
        .bind(user.user_id())
        .execute(&db)
        .await
        .map_err(map_db_error)?;
    let rows = sqlx::query_as::<_, DeviceRow>(sqlx::AssertSqlSafe(format!(
        "{DEVICE_SELECT} WHERE tenant_id = $1 AND user_id = $2 ORDER BY created_at DESC"
    )))
    .bind(user.tenant_id())
    .bind(user.user_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn revoke_device(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    require(&user, "connect.use")?;
    let affected = sqlx::query(
        "UPDATE connect.devices SET status = 'revoked' \
         WHERE id = $1 AND tenant_id = $2 AND user_id = $3 AND status = 'active'",
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(user.user_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?
    .rows_affected();
    if affected == 0 {
        return Err(ApiError::NotFound);
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn user_devices(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(user_id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<DeviceRow>>>> {
    require(&user, "connect.use")?;
    let rows = sqlx::query_as::<_, DeviceRow>(sqlx::AssertSqlSafe(format!(
        "{DEVICE_SELECT} WHERE tenant_id = $1 AND user_id = $2 AND status = 'active' ORDER BY created_at DESC"
    )))
    .bind(user.tenant_id())
    .bind(user_id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn directory(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<DirectoryRow>>>> {
    require(&user, "connect.use")?;
    // Every active account in the tenant can be messaged, not just users with
    // an HR employee record: school staff are auth users without one (the
    // employee-only join left the picker empty for them).
    let rows = sqlx::query_as::<_, DirectoryRow>(
        r#"SELECT u.id AS user_id,
                  e.id AS employee_id,
                  COALESCE(NULLIF(trim(e.first_name || ' ' || e.last_name), ''), u.full_name) AS name,
                  EXISTS (SELECT 1 FROM connect.devices d
                          WHERE d.tenant_id = u.tenant_id AND d.user_id = u.id AND d.status = 'active') AS has_device
           FROM auth.users u
           LEFT JOIN emp.employees e ON e.user_id = u.id AND e.tenant_id = u.tenant_id
           WHERE u.tenant_id = $1 AND u.id <> $2 AND u.status = 'active'
           ORDER BY name
           LIMIT 200"#,
    )
    .bind(user.tenant_id())
    .bind(user.user_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

// ---------- conversations ----------

async fn ensure_user_exists(db: &Db, tenant_id: Uuid, user_id: Uuid) -> ApiResult<()> {
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM auth.users WHERE id = $1 AND tenant_id = $2)",
    )
    .bind(user_id)
    .bind(tenant_id)
    .fetch_one(db)
    .await
    .map_err(map_db_error)?;
    if !exists {
        return Err(ApiError::Validation("user not found in your tenant".into()));
    }
    Ok(())
}

async fn create_conversation(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<ConversationCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<ConversationRow>>)> {
    require(&user, "connect.use")?;
    let me = user.user_id();
    let (kind, name, others): (&str, Option<String>, Vec<Uuid>) = match body.kind.as_str() {
        "direct" => {
            let other = body
                .other_user_id
                .ok_or_else(|| ApiError::Validation("other_user_id is required".into()))?;
            if other == me {
                return Err(ApiError::Validation(
                    "cannot create a direct conversation with yourself".into(),
                ));
            }
            ensure_user_exists(&db, user.tenant_id(), other).await?;
            // Reuse the existing direct conversation with exactly this pair.
            let existing: Option<Uuid> = sqlx::query_scalar(
                r#"SELECT c.id FROM connect.conversations c
                   WHERE c.tenant_id = $1 AND c.kind = 'direct'
                     AND EXISTS (SELECT 1 FROM connect.conversation_members m
                                 WHERE m.conversation_id = c.id AND m.user_id = $2)
                     AND EXISTS (SELECT 1 FROM connect.conversation_members m
                                 WHERE m.conversation_id = c.id AND m.user_id = $3)
                     AND NOT EXISTS (SELECT 1 FROM connect.conversation_members m
                                     WHERE m.conversation_id = c.id AND m.user_id NOT IN ($2, $3))
                   LIMIT 1"#,
            )
            .bind(user.tenant_id())
            .bind(me)
            .bind(other)
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?;
            if let Some(id) = existing {
                let row = load_conversation(&db, &user, id).await?;
                return Ok((StatusCode::OK, Json(ApiResponse::new(row))));
            }
            ("direct", None, vec![other])
        }
        "group" => {
            let mut members: Vec<Uuid> = body.member_user_ids.clone().unwrap_or_default();
            members.retain(|id| *id != me);
            members.sort();
            members.dedup();
            if members.is_empty() {
                return Err(ApiError::Validation(
                    "group needs at least one other member".into(),
                ));
            }
            if members.len() + 1 > MAX_MEMBERS {
                return Err(ApiError::Validation("group is too large".into()));
            }
            for m in &members {
                ensure_user_exists(&db, user.tenant_id(), *m).await?;
            }
            let name = body
                .name
                .clone()
                .map(|s| s.trim().chars().take(120).collect::<String>());
            ("group", name, members)
        }
        _ => {
            return Err(ApiError::Validation("kind must be direct or group".into()));
        }
    };

    let mut tx = db.begin().await.map_err(map_db_error)?;
    let conv_id: Uuid = sqlx::query_scalar(
        "INSERT INTO connect.conversations (tenant_id, kind, name, created_by) \
         VALUES ($1,$2,$3,$4) RETURNING id",
    )
    .bind(user.tenant_id())
    .bind(kind)
    .bind(name.as_deref())
    .bind(me)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    sqlx::query(
        "INSERT INTO connect.conversation_members (tenant_id, conversation_id, user_id, role) \
         VALUES ($1,$2,$3,'owner')",
    )
    .bind(user.tenant_id())
    .bind(conv_id)
    .bind(me)
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    for m in &others {
        sqlx::query(
            "INSERT INTO connect.conversation_members (tenant_id, conversation_id, user_id, role) \
             VALUES ($1,$2,$3,'member') ON CONFLICT DO NOTHING",
        )
        .bind(user.tenant_id())
        .bind(conv_id)
        .bind(m)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    }
    tx.commit().await.map_err(map_db_error)?;
    let row = load_conversation(&db, &user, conv_id).await?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn load_conversation(db: &Db, user: &AuthUser, id: Uuid) -> ApiResult<ConversationRow> {
    sqlx::query_as::<_, ConversationRow>(sqlx::AssertSqlSafe(format!(
        "{CONVERSATION_SELECT} \
         JOIN connect.conversation_members me ON me.conversation_id = c.id AND me.user_id = $3 \
         WHERE c.id = $1 AND c.tenant_id = $2"
    )))
    .bind(id)
    .bind(user.tenant_id())
    .bind(user.user_id())
    .fetch_optional(db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)
}

/// Kind and the caller's role in a conversation (None when not a member).
async fn conversation_access(
    db: &Db,
    tenant_id: Uuid,
    conv_id: Uuid,
    user_id: Uuid,
) -> ApiResult<(String, Option<String>)> {
    let row: Option<(String, Option<String>)> = sqlx::query_as(
        r#"SELECT c.kind, m.role
           FROM connect.conversations c
           LEFT JOIN connect.conversation_members m
             ON m.conversation_id = c.id AND m.user_id = $3
           WHERE c.id = $1 AND c.tenant_id = $2"#,
    )
    .bind(conv_id)
    .bind(tenant_id)
    .bind(user_id)
    .fetch_optional(db)
    .await
    .map_err(map_db_error)?;
    row.ok_or(ApiError::NotFound)
}

/// Group administration (rename, members, admin role) is owner-only and
/// groups-only: direct chats are fixed pairs.
async fn require_group_owner(db: &Db, user: &AuthUser, conv_id: Uuid) -> ApiResult<()> {
    let (kind, role) = conversation_access(db, user.tenant_id(), conv_id, user.user_id()).await?;
    if kind != "group" {
        return Err(ApiError::Validation(
            "only group conversations can be changed".into(),
        ));
    }
    if role.as_deref() != Some("owner") {
        return Err(ApiError::Forbidden);
    }
    Ok(())
}

async fn rename_conversation(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<ConversationUpdate>,
) -> ApiResult<Json<ApiResponse<ConversationRow>>> {
    require(&user, "connect.use")?;
    let name: String = non_empty(&body.name, "name")?.chars().take(120).collect();
    require_group_owner(&db, &user, id).await?;
    sqlx::query(
        "UPDATE connect.conversations SET name = $1, updated_at = now() WHERE id = $2 AND tenant_id = $3",
    )
    .bind(&name)
    .bind(id)
    .bind(user.tenant_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(
        load_conversation(&db, &user, id).await?,
    )))
}

async fn add_members(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<MembersAdd>,
) -> ApiResult<Json<ApiResponse<ConversationRow>>> {
    require(&user, "connect.use")?;
    require_group_owner(&db, &user, id).await?;
    let mut ids = body.user_ids;
    ids.sort();
    ids.dedup();
    ids.retain(|m| *m != user.user_id());
    if ids.is_empty() {
        return Err(ApiError::Validation("user_ids is required".into()));
    }
    let current: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM connect.conversation_members WHERE conversation_id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    if current as usize + ids.len() > MAX_MEMBERS {
        return Err(ApiError::Validation("group is too large".into()));
    }
    for m in &ids {
        ensure_user_exists(&db, user.tenant_id(), *m).await?;
    }
    let mut tx = db.begin().await.map_err(map_db_error)?;
    for m in &ids {
        sqlx::query(
            "INSERT INTO connect.conversation_members (tenant_id, conversation_id, user_id, role) \
             VALUES ($1,$2,$3,'member') ON CONFLICT DO NOTHING",
        )
        .bind(user.tenant_id())
        .bind(id)
        .bind(m)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    }
    sqlx::query(
        "UPDATE connect.conversations SET updated_at = now() WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(
        load_conversation(&db, &user, id).await?,
    )))
}

async fn set_member_role(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path((id, member_id)): Path<(Uuid, Uuid)>,
    Json(body): Json<MemberRoleUpdate>,
) -> ApiResult<Json<ApiResponse<ConversationRow>>> {
    require(&user, "connect.use")?;
    if body.role != "owner" && body.role != "member" {
        return Err(ApiError::Validation("role must be owner or member".into()));
    }
    require_group_owner(&db, &user, id).await?;
    let target: Option<String> = sqlx::query_scalar(
        "SELECT role FROM connect.conversation_members WHERE conversation_id = $1 AND user_id = $2 AND tenant_id = $3",
    )
    .bind(id)
    .bind(member_id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let target = target.ok_or(ApiError::NotFound)?;
    // Never leave the group without an admin.
    if body.role == "member" && target == "owner" {
        let owners: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM connect.conversation_members WHERE conversation_id = $1 AND tenant_id = $2 AND role = 'owner'",
        )
        .bind(id)
        .bind(user.tenant_id())
        .fetch_one(&db)
        .await
        .map_err(map_db_error)?;
        if owners <= 1 {
            return Err(ApiError::Conflict(
                "there must be at least one group admin".into(),
            ));
        }
    }
    sqlx::query(
        "UPDATE connect.conversation_members SET role = $1 WHERE conversation_id = $2 AND user_id = $3 AND tenant_id = $4",
    )
    .bind(&body.role)
    .bind(id)
    .bind(member_id)
    .bind(user.tenant_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(
        load_conversation(&db, &user, id).await?,
    )))
}

/// Remove a member from a group. Admins remove anyone; every member can
/// remove themselves (leave). Removing the last member drops the group, and
/// the last admin cannot leave while others remain.
async fn remove_member(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path((id, member_id)): Path<(Uuid, Uuid)>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "connect.use")?;
    let me = user.user_id();
    let (kind, my_role) = conversation_access(&db, user.tenant_id(), id, me).await?;
    if kind != "group" {
        return Err(ApiError::Validation(
            "only group conversations can be changed".into(),
        ));
    }
    let my_role = my_role.ok_or(ApiError::NotFound)?;
    let is_self = member_id == me;
    if !is_self && my_role != "owner" {
        return Err(ApiError::Forbidden);
    }
    let target_role: Option<String> = sqlx::query_scalar(
        "SELECT role FROM connect.conversation_members WHERE conversation_id = $1 AND user_id = $2 AND tenant_id = $3",
    )
    .bind(id)
    .bind(member_id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let target_role = target_role.ok_or(ApiError::NotFound)?;
    let remaining: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM connect.conversation_members WHERE conversation_id = $1 AND tenant_id = $2 AND user_id <> $3",
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(member_id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    if remaining == 0 {
        // Last member gone: the empty group is dropped with its members.
        sqlx::query("DELETE FROM connect.conversations WHERE id = $1 AND tenant_id = $2")
            .bind(id)
            .bind(user.tenant_id())
            .execute(&db)
            .await
            .map_err(map_db_error)?;
        return Ok(Json(ApiResponse::new(
            serde_json::json!({ "removed": true, "conversation_deleted": true }),
        )));
    }
    if target_role == "owner" {
        let other_owners: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM connect.conversation_members WHERE conversation_id = $1 AND tenant_id = $2 AND role = 'owner' AND user_id <> $3",
        )
        .bind(id)
        .bind(user.tenant_id())
        .bind(member_id)
        .fetch_one(&db)
        .await
        .map_err(map_db_error)?;
        if other_owners == 0 {
            return Err(ApiError::Conflict(
                "promote another member to group admin first".into(),
            ));
        }
    }
    sqlx::query(
        "DELETE FROM connect.conversation_members WHERE conversation_id = $1 AND user_id = $2 AND tenant_id = $3",
    )
    .bind(id)
    .bind(member_id)
    .bind(user.tenant_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    sqlx::query(
        "UPDATE connect.conversations SET updated_at = now() WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(
        serde_json::json!({ "removed": true, "conversation_deleted": false }),
    )))
}

async fn list_conversations(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<ConversationRow>>>> {
    require(&user, "connect.use")?;
    let rows = sqlx::query_as::<_, ConversationRow>(sqlx::AssertSqlSafe(format!(
        "{CONVERSATION_SELECT} \
         JOIN connect.conversation_members me ON me.conversation_id = c.id AND me.user_id = $2 \
         WHERE c.tenant_id = $1 ORDER BY c.updated_at DESC LIMIT 100"
    )))
    .bind(user.tenant_id())
    .bind(user.user_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn get_conversation(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<ConversationRow>>> {
    require(&user, "connect.use")?;
    Ok(Json(ApiResponse::new(
        load_conversation(&db, &user, id).await?,
    )))
}

// ---------- messages & attachments ----------

async fn send_message(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<MessageCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<MessageRow>>)> {
    require(&user, "connect.use")?;
    require_member(&db, &user, id).await?;
    let kind = body.kind.clone().unwrap_or_else(|| "chat".into());
    if !matches!(kind.as_str(), "chat" | "mail") {
        return Err(ApiError::Validation("kind must be chat or mail".into()));
    }
    validate_envelope_for(
        &db,
        &user,
        id,
        &body.envelope,
        MAX_MESSAGE_CIPHERTEXT,
        false,
    )
    .await?;
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let row = sqlx::query_as::<_, MessageRow>(
        r#"INSERT INTO connect.messages (tenant_id, conversation_id, sender_user_id, kind, envelope)
           VALUES ($1,$2,$3,$4,$5)
           RETURNING id, conversation_id, sender_user_id, kind, envelope, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(user.user_id())
    .bind(&kind)
    .bind(SqlxJson(body.envelope.clone()))
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    sqlx::query(
        "UPDATE connect.conversations SET updated_at = now() WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn list_messages(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Query(query): Query<MessageQuery>,
) -> ApiResult<Json<ApiResponse<Vec<MessageRow>>>> {
    require(&user, "connect.use")?;
    require_member(&db, &user, id).await?;
    let limit = query.limit.unwrap_or(200).clamp(1, 500);
    let rows = sqlx::query_as::<_, MessageRow>(
        r#"SELECT id, conversation_id, sender_user_id, kind, envelope, created_at
           FROM connect.messages
           WHERE tenant_id = $1 AND conversation_id = $2
           ORDER BY created_at ASC
           LIMIT $3"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(limit)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn send_attachment(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<AttachmentCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<AttachmentRow>>)> {
    require(&user, "connect.use")?;
    require_member(&db, &user, id).await?;
    if body.size_bytes <= 0 || body.size_bytes > MAX_ATTACHMENT_BYTES {
        return Err(ApiError::Validation(
            "size_bytes out of range (max 512 KiB in v1)".into(),
        ));
    }
    validate_envelope_for(
        &db,
        &user,
        id,
        &body.envelope,
        MAX_ATTACHMENT_CIPHERTEXT,
        true,
    )
    .await?;
    let row = sqlx::query_as::<_, AttachmentRow>(
        r#"INSERT INTO connect.attachments (tenant_id, conversation_id, sender_user_id, envelope, size_bytes)
           VALUES ($1,$2,$3,$4,$5)
           RETURNING id, conversation_id, message_id, sender_user_id, envelope, size_bytes, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(user.user_id())
    .bind(SqlxJson(body.envelope.clone()))
    .bind(body.size_bytes)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn list_attachments(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<AttachmentRow>>>> {
    require(&user, "connect.use")?;
    require_member(&db, &user, id).await?;
    let rows = sqlx::query_as::<_, AttachmentRow>(
        r#"SELECT id, conversation_id, message_id, sender_user_id,
                  envelope - 'ciphertext_b64' AS envelope, size_bytes, created_at
           FROM connect.attachments
           WHERE tenant_id = $1 AND conversation_id = $2
           ORDER BY created_at ASC
           LIMIT 100"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn attachment_content(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<AttachmentRow>>> {
    require(&user, "connect.use")?;
    let row = sqlx::query_as::<_, AttachmentRow>(
        r#"SELECT a.id, a.conversation_id, a.message_id, a.sender_user_id, a.envelope, a.size_bytes, a.created_at
           FROM connect.attachments a
           JOIN connect.conversation_members m ON m.conversation_id = a.conversation_id
           WHERE a.id = $1 AND a.tenant_id = $2 AND m.user_id = $3"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(user.user_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(row)))
}

/// Meetings are deliberately not faked: no SFU/TURN provider is configured
/// for this deployment, and transport-only WebRTC must not be labelled E2EE.
async fn meeting_status(user: AuthUser) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "connect.use")?;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "available": false,
        "reason": "No media server (SFU/TURN) is configured for this deployment. Meetings are disabled rather than downgraded to transport-only encryption."
    }))))
}

/// Full standalone router (health + domain), used by this service's own binary.
pub fn router(db: Db, jwt: JwtConfig, internal_token: String) -> Router {
    domain_router(db, jwt, internal_token)
        .route("/healthz", get(health::healthz))
        .route("/health/live", get(health::healthz))
        .route("/readyz", get(health::readyz))
        .route("/health/ready", get(health::readyz))
        .route("/metrics", get(health::metrics))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn envelope(wrapped: serde_json::Value) -> serde_json::Value {
        serde_json::json!({
            "v": 1,
            "alg": ENVELOPE_ALG,
            "nonce_b64": "AAECAwQFBgcICQoL",
            "ciphertext_b64": "c2VjcmV0LWNpcGhlcnRleHQ=",
            "wrapped_keys": wrapped,
        })
    }

    fn fixtures() -> (HashSet<Uuid>, HashMap<Uuid, Uuid>, Uuid, Uuid, Uuid, Uuid) {
        let (a, b) = (Uuid::new_v4(), Uuid::new_v4());
        let (da, db) = (Uuid::new_v4(), Uuid::new_v4());
        (
            HashSet::from([a, b]),
            HashMap::from([(da, a), (db, b)]),
            a,
            b,
            da,
            db,
        )
    }

    #[test]
    fn accepts_full_coverage() {
        let (members, devices, a, b, da, db) = fixtures();
        let env = envelope(serde_json::json!([
            {"user_id": a, "device_id": da, "wrapped_dek_b64": "x".repeat(512)},
            {"user_id": b, "device_id": db, "wrapped_dek_b64": "x".repeat(512)},
        ]));
        assert!(validate_envelope(&env, 1000, false, &members, &devices).is_ok());
    }

    #[test]
    fn rejects_missing_member_and_outsider() {
        let (members, devices, a, _b, da, _db) = fixtures();
        let only_a = envelope(serde_json::json!([
            {"user_id": a, "device_id": da, "wrapped_dek_b64": "x".repeat(512)},
        ]));
        assert!(validate_envelope(&only_a, 1000, false, &members, &devices).is_err());

        let outsider = Uuid::new_v4();
        let with_outsider = envelope(serde_json::json!([
            {"user_id": a, "device_id": da, "wrapped_dek_b64": "x".repeat(512)},
            {"user_id": outsider, "device_id": da, "wrapped_dek_b64": "x".repeat(512)},
        ]));
        assert!(validate_envelope(&with_outsider, 1000, false, &members, &devices).is_err());
    }

    #[test]
    fn rejects_wrong_alg_and_short_nonce() {
        let (members, devices, a, b, da, db) = fixtures();
        let mut env = envelope(serde_json::json!([
            {"user_id": a, "device_id": da, "wrapped_dek_b64": "x".repeat(512)},
            {"user_id": b, "device_id": db, "wrapped_dek_b64": "x".repeat(512)},
        ]));
        env["alg"] = serde_json::json!("AES-only");
        assert!(validate_envelope(&env, 1000, false, &members, &devices).is_err());

        let mut env = envelope(serde_json::json!([
            {"user_id": a, "device_id": da, "wrapped_dek_b64": "x".repeat(512)},
            {"user_id": b, "device_id": db, "wrapped_dek_b64": "x".repeat(512)},
        ]));
        env["nonce_b64"] = serde_json::json!("AAAA");
        assert!(validate_envelope(&env, 1000, false, &members, &devices).is_err());
    }
}
