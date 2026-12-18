//! SCIM 2.0 user provisioning (RFC 7643 / RFC 7644), mounted at `/scim/v2`.
//!
//! Authentication is a deployment-wide bearer token, not a user session: the
//! IdP sends `Authorization: Bearer $SCIM_TOKEN` on every request (including
//! the discovery documents). When `SCIM_TOKEN` is not configured the endpoints
//! answer 503 ("SCIM is not configured"); a missing or wrong token is 401.
//!
//! SCIM is tenant-agnostic infrastructure, so the target tenant is resolved
//! against `org.tenants` from:
//! - the `X-Tenant-Id` header (accepted on every endpoint), or
//! - the `urn:myhrms:params:scim:schemas:extension:tenant` member of a POST or
//!   PATCH body: a tenant UUID or slug string, or an object carrying
//!   `tenantId`/`value`.
//!
//! When both are sent they must resolve to the same tenant. Reads and deletes
//! carry no body, so they always need the header. Tenant operations go through
//! `pool_for_tenant`, exactly like the `/internal/*` endpoints.
//!
//! Mapping to `auth.users`: `userName` <-> `email` (stored lowercased),
//! `name.givenName`/`name.familyName` <-> the first word and remainder of
//! `full_name`, and `active` <-> `status` (`true` = `active`, `false` =
//! `disabled`). SCIM-passed passwords are ignored: new accounts get a hash of
//! a random secret nobody knows and must go through the normal reset flow.

use axum::Json;
use axum::Router;
use axum::extract::rejection::{JsonRejection, QueryRejection};
use axum::extract::{Extension, FromRequestParts, Path, Query};
use axum::http::header::{AUTHORIZATION, CONTENT_TYPE, WWW_AUTHENTICATE};
use axum::http::request::Parts;
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use chrono::{DateTime, Utc};
use hrms_common::ApiError;
use hrms_database::{Db, pool_for_tenant};
use hrms_security::hash_password;
use serde::Deserialize;
use serde_json::{Map, Value, json};
use sqlx::FromRow;
use uuid::Uuid;

const TENANT_EXTENSION: &str = "urn:myhrms:params:scim:schemas:extension:tenant";
const USER_SCHEMA: &str = "urn:ietf:params:scim:schemas:core:2.0:User";
const ERROR_SCHEMA: &str = "urn:ietf:params:scim:api:messages:2.0:Error";
const LIST_SCHEMA: &str = "urn:ietf:params:scim:api:messages:2.0:ListResponse";
const SCIM_CONTENT_TYPE: &str = "application/scim+json";
const DEFAULT_PAGE_SIZE: i64 = 100;
const MAX_PAGE_SIZE: i64 = 200;

/// Deployment-wide SCIM bearer token (`SCIM_TOKEN`), supplied as a request
/// extension by the service entrypoint (and by tests per router).
#[derive(Clone)]
pub struct ScimToken(pub Option<String>);

pub(super) fn routes() -> Router {
    Router::new()
        .route(
            "/scim/v2/ServiceProviderConfig",
            get(service_provider_config),
        )
        .route("/scim/v2/ResourceTypes", get(resource_types))
        .route("/scim/v2/Schemas", get(schemas))
        .route("/scim/v2/Users", get(list_users).post(create_user))
        .route(
            "/scim/v2/Users/{id}",
            get(get_user).patch(patch_user).delete(delete_user),
        )
}

// ---------------------------------------------------------------- errors

/// SCIM error response (`urn:ietf:params:scim:api:messages:2.0:Error`), used
/// for everything under `/scim/v2` so clients never see the generic envelope.
struct ScimError {
    status: StatusCode,
    detail: String,
    scim_type: Option<&'static str>,
}

impl ScimError {
    fn new(status: StatusCode, detail: impl Into<String>, scim_type: Option<&'static str>) -> Self {
        Self {
            status,
            detail: detail.into(),
            scim_type,
        }
    }

    fn unauthorized() -> Self {
        Self::new(StatusCode::UNAUTHORIZED, "bearer token required", None)
    }

    fn not_configured() -> Self {
        Self::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "SCIM is not configured",
            None,
        )
    }

    fn not_found(detail: impl Into<String>) -> Self {
        Self::new(StatusCode::NOT_FOUND, detail, None)
    }

    fn invalid_value(detail: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, detail, Some("invalidValue"))
    }

    fn invalid_syntax(detail: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, detail, Some("invalidSyntax"))
    }

    fn invalid_filter(detail: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, detail, Some("invalidFilter"))
    }

    fn invalid_path(detail: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, detail, Some("invalidPath"))
    }

    fn uniqueness(detail: impl Into<String>) -> Self {
        Self::new(StatusCode::CONFLICT, detail, Some("uniqueness"))
    }

    fn internal() -> Self {
        Self::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal server error",
            None,
        )
    }
}

impl IntoResponse for ScimError {
    fn into_response(self) -> Response {
        let mut body = json!({
            "schemas": [ERROR_SCHEMA],
            "detail": self.detail,
            "status": self.status.as_u16().to_string(),
        });
        if let Some(scim_type) = self.scim_type {
            body["scimType"] = json!(scim_type);
        }
        let mut response = (self.status, Json(body)).into_response();
        response
            .headers_mut()
            .insert(CONTENT_TYPE, HeaderValue::from_static(SCIM_CONTENT_TYPE));
        if self.status == StatusCode::UNAUTHORIZED {
            response
                .headers_mut()
                .insert(WWW_AUTHENTICATE, HeaderValue::from_static("Bearer"));
        }
        response
    }
}

/// Successful SCIM response with the `application/scim+json` content type.
struct ScimJson(Value);

impl IntoResponse for ScimJson {
    fn into_response(self) -> Response {
        (
            [(CONTENT_TYPE, HeaderValue::from_static(SCIM_CONTENT_TYPE))],
            Json(self.0),
        )
            .into_response()
    }
}

// ------------------------------------------------------------ authentication

/// Constant-time equality, same pattern as `hrms_security::InternalAuth`'s
/// internal-token check (that helper is private to the security crate).
/// Length differences are folded into the accumulator and the loop always runs
/// to the longer input so timing does not leak how many leading bytes matched.
fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    let mut diff: u8 = if a.len() == b.len() { 0 } else { 1 };
    for i in 0..a.len().max(b.len()) {
        let x = a.get(i).copied().unwrap_or(0);
        let y = b.get(i).copied().unwrap_or(0);
        diff |= x ^ y;
    }
    diff == 0
}

/// Validates `Authorization: Bearer <SCIM_TOKEN>`.
struct ScimAuth;

impl<S> FromRequestParts<S> for ScimAuth
where
    S: Send + Sync,
{
    type Rejection = ScimError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let Extension(ScimToken(expected)) =
            Extension::<ScimToken>::from_request_parts(parts, state)
                .await
                .map_err(|_| ScimError::not_configured())?;
        let Some(expected) = expected
            .as_deref()
            .map(str::trim)
            .filter(|token| !token.is_empty())
        else {
            return Err(ScimError::not_configured());
        };
        let provided = parts
            .headers
            .get(AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.strip_prefix("Bearer "))
            .ok_or_else(ScimError::unauthorized)?;
        if !constant_time_eq(provided.as_bytes(), expected.as_bytes()) {
            return Err(ScimError::unauthorized());
        }
        Ok(Self)
    }
}

// ------------------------------------------------------------ tenant resolution

async fn lookup_tenant(db: &Db, raw: &str) -> Result<Uuid, ScimError> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Err(ScimError::invalid_value("tenant must not be empty"));
    }
    let found: Option<Uuid> = if let Ok(id) = Uuid::parse_str(raw) {
        sqlx::query_scalar("SELECT id FROM org.tenants WHERE id = $1")
            .bind(id)
            .fetch_optional(db)
            .await
    } else {
        sqlx::query_scalar("SELECT id FROM org.tenants WHERE slug = $1")
            .bind(raw)
            .fetch_optional(db)
            .await
    }
    .map_err(|error| scim_db_error(error, None))?;
    found.ok_or_else(|| ScimError::invalid_value(format!("unknown tenant: {raw}")))
}

fn tenant_extension_value(payload: &Value) -> Option<&str> {
    match payload.get(TENANT_EXTENSION)? {
        Value::String(value) => Some(value.as_str()),
        Value::Object(map) => map
            .get("tenantId")
            .or_else(|| map.get("value"))
            .and_then(Value::as_str),
        _ => None,
    }
}

async fn resolve_tenant(
    db: &Db,
    headers: &HeaderMap,
    payload: Option<&Value>,
) -> Result<Uuid, ScimError> {
    let from_header = headers
        .get("x-tenant-id")
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let from_payload = payload.and_then(tenant_extension_value);
    match (from_header, from_payload) {
        (Some(header), Some(extension)) => {
            let header_tenant = lookup_tenant(db, header).await?;
            let extension_tenant = lookup_tenant(db, extension).await?;
            if header_tenant != extension_tenant {
                return Err(ScimError::invalid_value(
                    "X-Tenant-Id and the tenant extension disagree",
                ));
            }
            Ok(header_tenant)
        }
        (Some(value), None) | (None, Some(value)) => lookup_tenant(db, value).await,
        (None, None) => Err(ScimError::invalid_value(
            "tenant is required: send the X-Tenant-Id header or the tenant extension",
        )),
    }
}

async fn tenant_pool(master: &Db, tenant_id: Uuid) -> Result<Db, ScimError> {
    pool_for_tenant(master, tenant_id, 5)
        .await
        .map_err(scim_api_error)
}

fn scim_api_error(error: ApiError) -> ScimError {
    match error {
        ApiError::NotFound => ScimError::not_found("tenant not found"),
        ApiError::Forbidden => {
            ScimError::new(StatusCode::FORBIDDEN, "tenant is not available", None)
        }
        ApiError::Conflict(detail) => ScimError::new(StatusCode::CONFLICT, detail, None),
        ApiError::Validation(detail) => ScimError::invalid_value(detail),
        _ => ScimError::internal(),
    }
}

fn scim_db_error(error: sqlx::Error, unique_detail: Option<&str>) -> ScimError {
    match &error {
        sqlx::Error::Database(db) if db.code().as_deref() == Some("23505") => {
            ScimError::uniqueness(
                unique_detail.unwrap_or("a resource with these unique values already exists"),
            )
        }
        sqlx::Error::Database(db) if db.code().as_deref() == Some("23503") => {
            ScimError::invalid_value("referenced record does not exist")
        }
        sqlx::Error::Database(db) if db.code().as_deref() == Some("42501") => ScimError::new(
            StatusCode::CONFLICT,
            "the account is protected; disable it instead",
            None,
        ),
        _ => {
            tracing::error!(error = %error, "SCIM database error");
            ScimError::internal()
        }
    }
}

// ------------------------------------------------------------ user mapping

#[derive(FromRow)]
struct ScimUserRow {
    id: Uuid,
    email: String,
    full_name: String,
    status: String,
    created_at: DateTime<Utc>,
}

fn is_active(status: &str) -> bool {
    status == "active"
}

fn status_for(active: bool) -> &'static str {
    if active { "active" } else { "disabled" }
}

fn split_name(full_name: &str) -> (String, String) {
    let full_name = full_name.trim();
    match full_name.split_once(char::is_whitespace) {
        Some((given, family)) => (given.to_string(), family.trim().to_string()),
        None => (full_name.to_string(), String::new()),
    }
}

fn join_name(given: &str, family: &str) -> String {
    [given.trim(), family.trim()]
        .iter()
        .filter(|part| !part.is_empty())
        .map(|part| part.to_string())
        .collect::<Vec<_>>()
        .join(" ")
}

fn user_resource(row: &ScimUserRow, tenant_id: Uuid) -> Value {
    let (given, family) = split_name(&row.full_name);
    let mut name = Map::new();
    if !given.is_empty() {
        name.insert("givenName".into(), json!(given));
    }
    if !family.is_empty() {
        name.insert("familyName".into(), json!(family));
    }
    name.insert("formatted".into(), json!(row.full_name));

    let mut resource = Map::new();
    resource.insert("schemas".into(), json!([USER_SCHEMA, TENANT_EXTENSION]));
    resource.insert("id".into(), json!(row.id));
    resource.insert("userName".into(), json!(row.email));
    resource.insert("name".into(), Value::Object(name));
    resource.insert("displayName".into(), json!(row.full_name));
    resource.insert("active".into(), json!(is_active(&row.status)));
    resource.insert(
        "emails".into(),
        json!([{"value": row.email, "type": "work", "primary": true}]),
    );
    resource.insert(
        "meta".into(),
        json!({
            "resourceType": "User",
            // auth.users has no updated_at: lastModified mirrors created.
            "created": row.created_at.to_rfc3339(),
            "lastModified": row.created_at.to_rfc3339(),
            "location": format!("/scim/v2/Users/{}", row.id),
        }),
    );
    resource.insert(TENANT_EXTENSION.into(), json!({ "tenantId": tenant_id }));
    Value::Object(resource)
}

fn payload_user_name(payload: &Value) -> Result<String, ScimError> {
    let user_name = payload
        .get("userName")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| ScimError::invalid_value("userName is required"))?;
    if !user_name.contains('@') {
        return Err(ScimError::invalid_value(
            "userName must be an email address",
        ));
    }
    Ok(user_name.to_lowercase())
}

fn payload_full_name(payload: &Value) -> String {
    let name = payload.get("name");
    let text = |field: &str| -> &str {
        name.and_then(|name| name.get(field))
            .and_then(Value::as_str)
            .unwrap_or("")
    };
    let joined = join_name(text("givenName"), text("familyName"));
    if !joined.is_empty() {
        return joined;
    }
    if let Some(value) = payload.get("displayName").and_then(Value::as_str)
        && !value.trim().is_empty()
    {
        return value.trim().to_string();
    }
    let formatted = text("formatted");
    formatted.trim().to_string()
}

fn payload_active(payload: &Value) -> Result<bool, ScimError> {
    match payload.get("active") {
        None => Ok(true),
        Some(Value::Bool(active)) => Ok(*active),
        Some(_) => Err(ScimError::invalid_value("active must be a boolean")),
    }
}

/// Hash of a random secret nobody knows: SCIM never carries credentials, so a
/// provisioned account can only be used after a separate password reset.
fn unusable_password_hash() -> Result<String, ScimError> {
    let secret = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    hash_password(&secret).map_err(|_| ScimError::internal())
}

// ------------------------------------------------------------ discovery

fn service_provider_config_document() -> Value {
    json!({
        "schemas": ["urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig"],
        "documentationUri": "https://www.rfc-editor.org/rfc/rfc7644",
        "patch": { "supported": true },
        "bulk": { "supported": false, "maxOperations": 0, "maxPayloadSize": 0 },
        "filter": { "supported": true, "maxResults": MAX_PAGE_SIZE },
        "changePassword": { "supported": false },
        "sort": { "supported": false },
        "etag": { "supported": false },
        "authenticationSchemes": [{
            "type": "oauthbearertoken",
            "name": "OAuth Bearer Token",
            "description": "Deployment-provisioned SCIM bearer token (SCIM_TOKEN)",
            "specUri": "https://www.rfc-editor.org/info/rfc6750",
            "primary": true
        }]
    })
}

fn resource_types_document() -> Value {
    json!({
        "schemas": [LIST_SCHEMA],
        "totalResults": 1,
        "itemsPerPage": 1,
        "startIndex": 1,
        "Resources": [{
            "schemas": ["urn:ietf:params:scim:schemas:core:2.0:ResourceType"],
            "id": "User",
            "name": "User",
            "endpoint": "/Users",
            "description": "MyHRMS user account",
            "schema": USER_SCHEMA,
            "schemaExtensions": [{ "schema": TENANT_EXTENSION, "required": false }],
            "meta": { "resourceType": "ResourceType", "location": "/scim/v2/ResourceTypes/User" }
        }]
    })
}

fn schemas_document() -> Value {
    json!({
        "schemas": [LIST_SCHEMA],
        "totalResults": 2,
        "itemsPerPage": 2,
        "startIndex": 1,
        "Resources": [
            {
                "schemas": ["urn:ietf:params:scim:schemas:core:2.0:Schema"],
                "id": USER_SCHEMA,
                "name": "User",
                "description": "MyHRMS user account",
                "attributes": [
                    {
                        "name": "userName", "type": "string", "multiValued": false,
                        "required": true, "caseExact": false, "mutability": "readWrite",
                        "returned": "default", "uniqueness": "server"
                    },
                    {
                        "name": "name", "type": "complex", "multiValued": false,
                        "required": false, "mutability": "readWrite", "returned": "default",
                        "subAttributes": [
                            { "name": "givenName", "type": "string", "multiValued": false, "required": false },
                            { "name": "familyName", "type": "string", "multiValued": false, "required": false },
                            { "name": "formatted", "type": "string", "multiValued": false, "required": false, "mutability": "readOnly" }
                        ]
                    },
                    {
                        "name": "displayName", "type": "string", "multiValued": false,
                        "required": false, "mutability": "readWrite", "returned": "default"
                    },
                    {
                        "name": "active", "type": "boolean", "multiValued": false,
                        "required": false, "mutability": "readWrite", "returned": "default"
                    }
                ],
                "meta": {
                    "resourceType": "Schema",
                    "location": format!("/scim/v2/Schemas/{USER_SCHEMA}")
                }
            },
            {
                "schemas": ["urn:ietf:params:scim:schemas:core:2.0:Schema"],
                "id": TENANT_EXTENSION,
                "name": "Tenant",
                "description": "MyHRMS tenant selector for SCIM provisioning",
                "attributes": [{
                    "name": "tenantId", "type": "string", "multiValued": false,
                    "required": false, "mutability": "readWrite", "returned": "default",
                    "description": "Tenant UUID or slug, resolved against org.tenants"
                }],
                "meta": { "resourceType": "Schema" }
            }
        ]
    })
}

async fn service_provider_config(_auth: ScimAuth) -> ScimJson {
    ScimJson(service_provider_config_document())
}

async fn resource_types(_auth: ScimAuth) -> ScimJson {
    ScimJson(resource_types_document())
}

async fn schemas(_auth: ScimAuth) -> ScimJson {
    ScimJson(schemas_document())
}

// ------------------------------------------------------------ users: list

#[derive(Debug, Default, Deserialize)]
struct ListQuery {
    #[serde(default)]
    filter: Option<String>,
    #[serde(default, rename = "startIndex")]
    start_index: Option<String>,
    #[serde(default)]
    count: Option<String>,
}

fn query_int(raw: Option<&str>, name: &str) -> Result<Option<i64>, ScimError> {
    raw.map(|value| {
        value
            .trim()
            .parse::<i64>()
            .map_err(|_| ScimError::invalid_value(format!("{name} must be an integer")))
    })
    .transpose()
}

/// Only `userName eq "..."` is supported; anything else is a SCIM
/// `invalidFilter` error rather than silently returning everything.
fn parse_user_filter(raw: Option<&str>) -> Result<Option<String>, ScimError> {
    let Some(raw) = raw.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };
    let mut parts = raw.splitn(3, ' ');
    let attribute = parts.next().unwrap_or_default();
    let operator = parts.next().unwrap_or_default();
    let value = parts.next().unwrap_or_default().trim();
    if !attribute.eq_ignore_ascii_case("userName") || !operator.eq_ignore_ascii_case("eq") {
        return Err(ScimError::invalid_filter(
            "only the filter userName eq \"...\" is supported",
        ));
    }
    let value = value.trim_matches('"').trim();
    if value.is_empty() {
        return Err(ScimError::invalid_filter("userName filter needs a value"));
    }
    Ok(Some(value.to_lowercase()))
}

async fn list_users(
    _auth: ScimAuth,
    Extension(db): Extension<Db>,
    headers: HeaderMap,
    query: Result<Query<ListQuery>, QueryRejection>,
) -> Result<ScimJson, ScimError> {
    let Query(query) = query.map_err(|_| ScimError::invalid_value("invalid query string"))?;
    let tenant_id = resolve_tenant(&db, &headers, None).await?;
    let tenant_db = tenant_pool(&db, tenant_id).await?;
    let email_filter = parse_user_filter(query.filter.as_deref())?;
    let start_index = query_int(query.start_index.as_deref(), "startIndex")?
        .unwrap_or(1)
        .max(1);
    let count = query_int(query.count.as_deref(), "count")?
        .unwrap_or(DEFAULT_PAGE_SIZE)
        .clamp(0, MAX_PAGE_SIZE);
    let offset = start_index - 1;

    let rows = sqlx::query_as::<_, ScimUserRow>(
        r#"SELECT id, email, full_name, status, created_at FROM auth.users
           WHERE tenant_id = $1 AND ($2::text IS NULL OR lower(email) = $2)
           ORDER BY email, id LIMIT $3 OFFSET $4"#,
    )
    .bind(tenant_id)
    .bind(&email_filter)
    .bind(count)
    .bind(offset)
    .fetch_all(&tenant_db)
    .await
    .map_err(|error| scim_db_error(error, None))?;
    let total: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM auth.users
           WHERE tenant_id = $1 AND ($2::text IS NULL OR lower(email) = $2)"#,
    )
    .bind(tenant_id)
    .bind(&email_filter)
    .fetch_one(&tenant_db)
    .await
    .map_err(|error| scim_db_error(error, None))?;

    let mut body = Map::new();
    body.insert("schemas".into(), json!([LIST_SCHEMA]));
    body.insert("totalResults".into(), json!(total));
    body.insert("itemsPerPage".into(), json!(rows.len()));
    body.insert("startIndex".into(), json!(start_index));
    body.insert(
        "Resources".into(),
        Value::Array(
            rows.iter()
                .map(|row| user_resource(row, tenant_id))
                .collect(),
        ),
    );
    Ok(ScimJson(Value::Object(body)))
}

// ------------------------------------------------------------ users: read

fn parse_resource_id(raw: &str) -> Result<Uuid, ScimError> {
    Uuid::parse_str(raw.trim()).map_err(|_| ScimError::not_found(format!("User {raw} not found")))
}

async fn fetch_user(db: &Db, tenant_id: Uuid, id: Uuid) -> Result<ScimUserRow, ScimError> {
    sqlx::query_as::<_, ScimUserRow>(
        r#"SELECT id, email, full_name, status, created_at FROM auth.users
           WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(tenant_id)
    .fetch_optional(db)
    .await
    .map_err(|error| scim_db_error(error, None))?
    .ok_or_else(|| ScimError::not_found(format!("User {id} not found")))
}

async fn get_user(
    _auth: ScimAuth,
    Extension(db): Extension<Db>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
) -> Result<ScimJson, ScimError> {
    let tenant_id = resolve_tenant(&db, &headers, None).await?;
    let tenant_db = tenant_pool(&db, tenant_id).await?;
    let id = parse_resource_id(&raw_id)?;
    let row = fetch_user(&tenant_db, tenant_id, id).await?;
    Ok(ScimJson(user_resource(&row, tenant_id)))
}

// ------------------------------------------------------------ users: create

async fn create_user(
    _auth: ScimAuth,
    Extension(db): Extension<Db>,
    headers: HeaderMap,
    body: Result<Json<Value>, JsonRejection>,
) -> Result<(StatusCode, ScimJson), ScimError> {
    let Json(payload) = body
        .map_err(|_| ScimError::invalid_syntax("request body must be a SCIM User JSON document"))?;
    if !payload.is_object() {
        return Err(ScimError::invalid_syntax(
            "request body must be a JSON object",
        ));
    }
    let tenant_id = resolve_tenant(&db, &headers, Some(&payload)).await?;
    let tenant_db = tenant_pool(&db, tenant_id).await?;
    let email = payload_user_name(&payload)?;
    let full_name = {
        let name = payload_full_name(&payload);
        if name.is_empty() { email.clone() } else { name }
    };
    let active = payload_active(&payload)?;
    // The payload's `password` member, if any, is deliberately ignored.
    let password_hash = unusable_password_hash()?;

    let inserted = sqlx::query_as::<_, ScimUserRow>(
        r#"INSERT INTO auth.users (tenant_id, email, full_name, password_hash, status)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id, email, full_name, status, created_at"#,
    )
    .bind(tenant_id)
    .bind(&email)
    .bind(&full_name)
    .bind(&password_hash)
    .bind(status_for(active))
    .fetch_one(&tenant_db)
    .await;
    let row = match inserted {
        Ok(row) => row,
        Err(error) => {
            return Err(scim_db_error(
                error,
                Some("a user with this userName already exists"),
            ));
        }
    };
    Ok((
        StatusCode::CREATED,
        ScimJson(user_resource(&row, tenant_id)),
    ))
}

// ------------------------------------------------------------ users: patch

#[derive(Default)]
struct UserPatch {
    email: Option<String>,
    given_name: Option<String>,
    family_name: Option<String>,
    full_name: Option<String>,
    active: Option<bool>,
}

fn patch_apply(
    patch: &mut UserPatch,
    op: &str,
    path: Option<&str>,
    value: Option<&Value>,
) -> Result<(), ScimError> {
    let op = op.to_ascii_lowercase();
    if !matches!(op.as_str(), "add" | "replace" | "remove") {
        return Err(ScimError::invalid_syntax(format!(
            "unsupported PATCH op: {op}"
        )));
    }
    let Some(path) = path else {
        let Some(Value::Object(map)) = value else {
            return Err(ScimError::invalid_value(
                "pathless PATCH operations need an object value",
            ));
        };
        for (key, item) in map {
            if key == "name" && item.is_object() {
                for (sub_key, sub_item) in item.as_object().expect("checked object") {
                    patch_apply(patch, &op, Some(&format!("name.{sub_key}")), Some(sub_item))?;
                }
            } else {
                patch_apply(patch, &op, Some(key), Some(item))?;
            }
        }
        return Ok(());
    };
    match path.trim().to_ascii_lowercase().as_str() {
        "active" => {
            if op == "remove" {
                patch.active = Some(false);
            } else {
                let active = value
                    .and_then(Value::as_bool)
                    .ok_or_else(|| ScimError::invalid_value("active must be a boolean"))?;
                patch.active = Some(active);
            }
        }
        "username" => {
            if op == "remove" {
                return Err(ScimError::invalid_path("userName cannot be removed"));
            }
            let email = value
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .ok_or_else(|| ScimError::invalid_value("userName must be a string"))?;
            if !email.contains('@') {
                return Err(ScimError::invalid_value(
                    "userName must be an email address",
                ));
            }
            patch.email = Some(email.to_lowercase());
        }
        "name.givenname" => {
            patch.given_name = Some(
                value
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .trim()
                    .to_string(),
            );
        }
        "name.familyname" => {
            patch.family_name = Some(
                value
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .trim()
                    .to_string(),
            );
        }
        "displayname" | "name.formatted" => {
            let full_name = value
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .ok_or_else(|| ScimError::invalid_value("displayName must be a string"))?;
            patch.full_name = Some(full_name.to_string());
        }
        other => {
            return Err(ScimError::invalid_path(format!(
                "unsupported PATCH path: {other}"
            )));
        }
    }
    Ok(())
}

async fn patch_user(
    _auth: ScimAuth,
    Extension(db): Extension<Db>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
    body: Result<Json<Value>, JsonRejection>,
) -> Result<ScimJson, ScimError> {
    let Json(payload) = body.map_err(|_| {
        ScimError::invalid_syntax("request body must be a SCIM PatchOp JSON document")
    })?;
    let tenant_id = resolve_tenant(&db, &headers, Some(&payload)).await?;
    let tenant_db = tenant_pool(&db, tenant_id).await?;
    let id = parse_resource_id(&raw_id)?;
    let existing = fetch_user(&tenant_db, tenant_id, id).await?;

    let operations = payload
        .get("Operations")
        .or_else(|| payload.get("operations"))
        .and_then(Value::as_array)
        .ok_or_else(|| ScimError::invalid_syntax("PATCH body must carry an Operations array"))?;
    let mut patch = UserPatch::default();
    for operation in operations {
        let op = operation
            .get("op")
            .and_then(Value::as_str)
            .unwrap_or_default();
        patch_apply(
            &mut patch,
            op,
            operation.get("path").and_then(Value::as_str),
            operation.get("value"),
        )?;
    }

    let email = patch.email.unwrap_or_else(|| existing.email.clone());
    let mut full_name = existing.full_name.clone();
    if patch.given_name.is_some() || patch.family_name.is_some() {
        let (mut given, mut family) = split_name(&existing.full_name);
        if let Some(value) = patch.given_name {
            given = value;
        }
        if let Some(value) = patch.family_name {
            family = value;
        }
        full_name = join_name(&given, &family);
    }
    if let Some(value) = patch.full_name {
        full_name = value;
    }
    if full_name.trim().is_empty() {
        full_name = email.clone();
    }
    let status = patch
        .active
        .map(status_for)
        .map(str::to_string)
        .unwrap_or_else(|| existing.status.clone());

    let mut tx = tenant_db
        .begin()
        .await
        .map_err(|error| scim_db_error(error, None))?;
    let updated = sqlx::query_as::<_, ScimUserRow>(
        r#"UPDATE auth.users SET email = $3, full_name = $4, status = $5
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, email, full_name, status, created_at"#,
    )
    .bind(id)
    .bind(tenant_id)
    .bind(&email)
    .bind(&full_name)
    .bind(&status)
    .fetch_optional(&mut *tx)
    .await;
    let row = match updated {
        Ok(Some(row)) => row,
        Ok(None) => return Err(ScimError::not_found(format!("User {id} not found"))),
        Err(error) => {
            return Err(scim_db_error(
                error,
                Some("a user with this userName already exists"),
            ));
        }
    };
    if !is_active(&row.status) {
        // Same rule as the access-management status endpoint: a disabled
        // account is signed out everywhere.
        sqlx::query(
            "UPDATE auth.refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL",
        )
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(|error| scim_db_error(error, None))?;
    }
    tx.commit()
        .await
        .map_err(|error| scim_db_error(error, None))?;
    Ok(ScimJson(user_resource(&row, tenant_id)))
}

// ------------------------------------------------------------ users: delete

async fn delete_user(
    _auth: ScimAuth,
    Extension(db): Extension<Db>,
    headers: HeaderMap,
    Path(raw_id): Path<String>,
) -> Result<StatusCode, ScimError> {
    let tenant_id = resolve_tenant(&db, &headers, None).await?;
    let tenant_db = tenant_pool(&db, tenant_id).await?;
    let id = parse_resource_id(&raw_id)?;
    let deleted: Result<Option<Uuid>, sqlx::Error> =
        sqlx::query_scalar("DELETE FROM auth.users WHERE id = $1 AND tenant_id = $2 RETURNING id")
            .bind(id)
            .bind(tenant_id)
            .fetch_optional(&tenant_db)
            .await;
    match deleted {
        Ok(Some(_)) => Ok(StatusCode::NO_CONTENT),
        Ok(None) => Err(ScimError::not_found(format!("User {id} not found"))),
        Err(sqlx::Error::Database(db_err)) if db_err.code().as_deref() == Some("23503") => {
            Err(ScimError::new(
                StatusCode::CONFLICT,
                "user is referenced by other records; disable the account instead",
                None,
            ))
        }
        Err(error) => Err(scim_db_error(error, None)),
    }
}
