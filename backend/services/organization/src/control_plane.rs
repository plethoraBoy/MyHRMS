//! MyHRMSAdmin product control plane (Module Studio, API Studio, Service Registry).
//!
//! Every handler requires the platform `super_admin` role. Metadata lives in the
//! platform database only; tenant HR data is never read from here.

use axum::extract::{Extension, Path};
use axum::http::HeaderMap;
use axum::routing::{get, patch, post, put};
use axum::{Json, Router};
use chrono::Utc;
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::{Db, map_db_error};
use hrms_security::AuthUser;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::Row;
use uuid::Uuid;

pub fn routes() -> Router {
    Router::new()
        .route("/modules", get(list_modules).post(create_module))
        .route("/modules/{code}", get(module_detail).patch(update_module))
        .route("/modules/{code}/manifest", get(module_manifest))
        .route(
            "/organizations/{id}/module-matrix",
            get(organization_module_matrix),
        )
        .route("/module-requests", get(list_module_requests))
        .route("/module-requests/{id}", patch(decide_module_request))
        .route("/modules/{code}/lifecycle", post(set_lifecycle))
        .route("/modules/{code}/generate", post(generate_scaffold))
        .route("/modules/{code}/validate", post(validate_scaffold))
        .route("/modules/{code}/test", post(test_scaffold))
        .route("/modules/{code}/publish", post(publish_module))
        .route("/apis", get(list_apis).post(create_api))
        .route("/apis/openapi", get(api_openapi_registry))
        .route("/apis/{id}/generate", post(generate_api))
        .route("/apis/{id}", patch(update_api))
        .route("/apis/{id}/test", post(test_api))
        .route("/services", get(list_services).post(register_service))
        .route("/services/{identifier}", patch(update_service))
        .route("/features", get(list_features).post(create_feature))
        .route("/features/{code}", patch(update_feature))
        .route(
            "/tenant-features/{tenant_id}/{feature_code}",
            put(set_tenant_feature),
        )
        .route("/tenant-features/{tenant_id}", get(list_tenant_features))
        .route("/releases", get(list_releases))
        .route(
            "/entitlements/{tenant_id}/{module_code}",
            get(check_entitlement),
        )
        .route("/metrics", get(metrics))
        .route("/schema/entities", get(list_entities).post(create_entity))
        .route(
            "/schema/entities/{id}/columns",
            get(list_columns).post(add_column),
        )
        .route("/schema/entities/{id}/preview", get(preview_entity))
        .route(
            "/schema/entities/{id}/generate",
            post(generate_entity_migration),
        )
        .route("/schema/entities/{id}/apply", post(apply_entity_migration))
        .route("/schema/migrations", get(list_schema_migrations))
        .route("/billing/plans", get(list_plans).post(create_plan))
        .route("/billing/plans/{code}", patch(update_plan))
        .route(
            "/billing/plans/{code}/modules",
            get(plan_modules).put(set_plan_modules),
        )
        .route("/billing/sync-entitlements", post(sync_entitlements))
        .route(
            "/integrations",
            get(list_integrations).post(create_integration),
        )
        .route("/integrations/{id}", patch(update_integration))
        .route("/integrations/{id}/test", post(test_integration))
        .route("/integrations/{id}/deliveries", get(integration_deliveries))
}

// ------------------------------------------------------------ Integrations / webhooks

async fn list_integrations(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<Value>>>> {
    crate::api::require_platform(&user, &db).await?;
    let rows: Vec<Value> =
        sqlx::query_scalar("SELECT to_jsonb(i) FROM shared.integrations i ORDER BY i.code")
            .fetch_all(&db)
            .await
            .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn create_integration(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<Value>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let code = str_field(&body, "code").unwrap_or_default();
    let name = str_field(&body, "name").unwrap_or_default();
    let endpoint = str_field(&body, "endpoint").unwrap_or_default();
    if !valid_code(&code) || name.is_empty() {
        return Err(ApiError::Validation(
            "code, name and an http(s) endpoint are required".into(),
        ));
    }
    crate::webhook::parse_endpoint(&endpoint)?;
    let secret_ref = match str_field(&body, "secret") {
        Some(secret) if !secret.is_empty() => {
            Some(hrms_database::encrypt_secret(&db, &secret).await?)
        }
        _ => None,
    };
    let row = sqlx::query_scalar(
        r#"INSERT INTO shared.integrations (code, name, kind, endpoint, config, secret_ref)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING to_jsonb(integrations.*)"#,
    )
    .bind(code.clone())
    .bind(name)
    .bind(str_or(&body, "kind", "webhook"))
    .bind(endpoint)
    .bind(body.get("config").cloned().unwrap_or(json!({})))
    .bind(secret_ref)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    audit(&db, user.user_id(), "platform.integration.created", &code).await;
    Ok(Json(ApiResponse::new(row)))
}

async fn update_integration(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<Value>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    if let Some(endpoint) = str_field(&body, "endpoint") {
        crate::webhook::parse_endpoint(&endpoint)?;
    }
    let secret_ref = match str_field(&body, "secret") {
        Some(secret) if !secret.is_empty() => {
            Some(hrms_database::encrypt_secret(&db, &secret).await?)
        }
        _ => None,
    };
    let row = sqlx::query_scalar(
        r#"UPDATE shared.integrations SET
             name = COALESCE($2,name), endpoint = COALESCE($3,endpoint),
             config = COALESCE($4,config), secret_ref = COALESCE($5,secret_ref),
             status = COALESCE($6,status), updated_at = now()
           WHERE id = $1 RETURNING to_jsonb(integrations.*)"#,
    )
    .bind(id)
    .bind(str_field(&body, "name"))
    .bind(str_field(&body, "endpoint"))
    .bind(body.get("config").cloned())
    .bind(secret_ref)
    .bind(str_field(&body, "status"))
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(row)))
}

async fn integration_deliveries(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<Value>>>> {
    crate::api::require_platform(&user, &db).await?;
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(d) FROM shared.webhook_deliveries d
         WHERE d.integration_id = $1 ORDER BY d.created_at DESC LIMIT 50",
    )
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

/// Sends a signed test event. Secrets stay server-side and are never returned.
async fn test_integration(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let (endpoint, secret_ref): (String, Option<String>) =
        sqlx::query_as("SELECT endpoint, secret_ref FROM shared.integrations WHERE id = $1")
            .bind(id)
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?
            .ok_or(ApiError::NotFound)?;
    let url = crate::webhook::parse_endpoint(&endpoint)?;
    let secret = match secret_ref {
        Some(reference) => hrms_database::resolve_secret(&db, &reference).await?,
        None => String::new(),
    };
    let timestamp = Utc::now().timestamp().to_string();
    let payload = json!({
        "event": "integration.test",
        "timestamp": timestamp,
        "data": { "integration_id": id }
    });
    let body = payload.to_string();
    let signature = hex_hash(format!("{secret}:{timestamp}:{body}").as_bytes());
    let started = std::time::Instant::now();
    let result = crate::webhook::deliver(
        &url,
        body.clone(),
        vec![
            ("content-type".into(), "application/json".into()),
            ("x-hrms-signature".into(), signature),
            ("x-hrms-timestamp".into(), timestamp.clone()),
        ],
    )
    .await;
    let duration = started.elapsed().as_millis() as i32;
    let (status_code, status, error) = match result {
        Ok(response) => {
            let code = response.status().as_u16() as i32;
            (
                Some(code),
                if (200..300).contains(&code) {
                    "delivered"
                } else {
                    "failed"
                },
                None,
            )
        }
        Err(e) => (None, "failed", Some(e.to_string())),
    };
    sqlx::query(
        r#"INSERT INTO shared.webhook_deliveries
           (integration_id, event, payload, status_code, status, error, duration_ms)
           VALUES ($1,'integration.test',$2,$3,$4,$5,$6)"#,
    )
    .bind(id)
    .bind(payload)
    .bind(status_code)
    .bind(status)
    .bind(error.clone())
    .bind(duration)
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    audit(
        &db,
        user.user_id(),
        "platform.integration.tested",
        &id.to_string(),
    )
    .await;
    Ok(Json(ApiResponse::new(json!({
        "status": status,
        "status_code": status_code,
        "duration_ms": duration,
        "error": error,
    }))))
}

// ------------------------------------------------------------ Billing / plans

async fn list_plans(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<Value>>>> {
    crate::api::require_platform(&user, &db).await?;
    let rows: Vec<Value> = sqlx::query_scalar(
        r#"SELECT to_jsonb(p) || jsonb_build_object(
                'module_count', (SELECT count(*) FROM shared.plan_modules m WHERE m.plan = p.code))
           FROM shared.subscription_plans p ORDER BY p.code"#,
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn create_plan(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<Value>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let code = str_field(&body, "code").unwrap_or_default();
    let name = str_field(&body, "name").unwrap_or_default();
    if !valid_code(&code) || name.is_empty() {
        return Err(ApiError::Validation("code and name are required".into()));
    }
    // Fractional or negative prices used to silently become 0 (or wrap); reject.
    let price_cents: i64 = match body.get("price_cents") {
        None => 0,
        Some(Value::Number(n)) if n.as_i64().is_some_and(|v| (0..=1_000_000_000).contains(&v)) => {
            n.as_i64().unwrap_or(0)
        }
        _ => {
            return Err(ApiError::Validation(
                "price_cents must be a non-negative integer".into(),
            ));
        }
    };
    let interval = str_or(&body, "interval", "month");
    if !matches!(interval.as_str(), "month" | "year" | "week" | "day") {
        return Err(ApiError::Validation(
            "interval must be month, year, week or day".into(),
        ));
    }
    let row = sqlx::query_scalar(
        r#"INSERT INTO shared.subscription_plans (code, name, description, price_cents, currency, interval)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING to_jsonb(subscription_plans.*)"#,
    )
    .bind(code.clone())
    .bind(name)
    .bind(str_or(&body, "description", ""))
    .bind(price_cents as i32)
    .bind(str_or(&body, "currency", "INR"))
    .bind(interval)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    audit(&db, user.user_id(), "platform.plan.created", &code).await;
    Ok(Json(ApiResponse::new(row)))
}

/// Edit or archive (status='archived') a plan. A plan in use by tenants
/// cannot be archived; it can only be edited.
async fn update_plan(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(code): Path<String>,
    Json(body): Json<Value>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let status = str_or(&body, "status", "");
    if status == "archived" {
        let in_use: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM shared.tenant_subscription_plans WHERE plan = $1)",
        )
        .bind(&code)
        .fetch_one(&db)
        .await
        .map_err(map_db_error)?;
        if in_use {
            return Err(ApiError::Conflict(
                "plan is assigned to tenants; edit it instead of archiving".into(),
            ));
        }
    }
    let price_cents: Option<i64> = match body.get("price_cents") {
        None => None,
        Some(Value::Number(n)) if n.as_i64().is_some_and(|v| (0..=1_000_000_000).contains(&v)) => {
            n.as_i64()
        }
        _ => {
            return Err(ApiError::Validation(
                "price_cents must be a non-negative integer".into(),
            ));
        }
    };
    let row: Option<Value> = sqlx::query_scalar(
        r#"UPDATE shared.subscription_plans SET
              name = COALESCE($2, name),
              description = COALESCE($3, description),
              price_cents = COALESCE($4, price_cents),
              currency = COALESCE($5, currency),
              interval = COALESCE($6, interval),
              status = COALESCE($7, status)
           WHERE code = $1 RETURNING to_jsonb(subscription_plans.*)"#,
    )
    .bind(&code)
    .bind(str_field(&body, "name"))
    .bind(str_field(&body, "description"))
    .bind(price_cents.map(|v| v as i32))
    .bind(str_field(&body, "currency"))
    .bind(str_field(&body, "interval"))
    .bind(if status.is_empty() {
        None
    } else {
        Some(status.as_str())
    })
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let row = row.ok_or(ApiError::NotFound)?;
    audit(&db, user.user_id(), "platform.plan.updated", &code).await;
    Ok(Json(ApiResponse::new(row)))
}

async fn plan_modules(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(code): Path<String>,
) -> ApiResult<Json<ApiResponse<Vec<Value>>>> {
    crate::api::require_platform(&user, &db).await?;
    let rows: Vec<Value> = sqlx::query_scalar(
        r#"SELECT jsonb_build_object('module_code', m.module_code, 'name', p.name, 'enabled', m.enabled)
           FROM shared.plan_modules m JOIN shared.product_modules p ON p.code = m.module_code
           WHERE m.plan = $1 ORDER BY p.name"#,
    )
    .bind(code)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn set_plan_modules(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(code): Path<String>,
    Json(body): Json<Value>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let modules: Vec<String> = body
        .get("modules")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str())
                .filter(|value| valid_code(value))
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default();
    let mut tx = db.begin().await.map_err(map_db_error)?;
    sqlx::query("DELETE FROM shared.plan_modules WHERE plan = $1")
        .bind(&code)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    for module in &modules {
        sqlx::query("INSERT INTO shared.plan_modules (plan, module_code) VALUES ($1,$2)")
            .bind(&code)
            .bind(module)
            .execute(&mut *tx)
            .await
            .map_err(map_db_error)?;
    }
    tx.commit().await.map_err(map_db_error)?;
    audit(&db, user.user_id(), "platform.plan.modules", &code).await;
    Ok(Json(ApiResponse::new(
        json!({ "plan": code, "modules": modules }),
    )))
}

/// Materialises plan entitlements into a tenant's module assignments. Rows
/// explicitly set by an administrator (source='explicit') are never overwritten.
async fn sync_entitlements(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<Value>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let tenant_id = body
        .get("tenant_id")
        .and_then(Value::as_str)
        .ok_or_else(|| ApiError::Validation("tenant_id is required".into()))?
        .parse::<Uuid>()
        .map_err(|_| ApiError::Validation("invalid tenant_id".into()))?;
    let plan: Option<String> = sqlx::query_scalar(
        "SELECT plan FROM shared.tenant_subscription_plans WHERE tenant_id = $1 AND status = 'active'",
    )
    .bind(tenant_id)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let result = sqlx::query(
        r#"INSERT INTO shared.tenant_module_assignments (tenant_id, module_code, enabled, source)
           SELECT $1, m.module_code, m.enabled, 'plan' FROM shared.plan_modules m WHERE m.plan = $2
           ON CONFLICT (tenant_id, module_code) DO UPDATE
           SET enabled = EXCLUDED.enabled, updated_at = now()
           WHERE shared.tenant_module_assignments.source = 'plan'"#,
    )
    .bind(tenant_id)
    .bind(plan.unwrap_or_default())
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    audit(
        &db,
        user.user_id(),
        "platform.entitlements.synced",
        &tenant_id.to_string(),
    )
    .await;
    Ok(Json(ApiResponse::new(
        json!({ "synced": result.rows_affected() }),
    )))
}

// ------------------------------------------------------------ Schema Designer

fn safe_identifier(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 63
        && value.starts_with(|c: char| c.is_ascii_alphabetic() || c == '_')
        && value.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// Allowlisted column DEFAULT literals for generated DDL. Anything else
/// (expressions, string literals, comments) is rejected at design time
/// instead of being interpolated into migration SQL.
fn safe_default_value(default: &str) -> bool {
    let trimmed = default.trim();
    let lower = trimmed.to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "true" | "false" | "current_timestamp" | "current_date" | "now()" | "gen_random_uuid()"
    ) || (!trimmed.is_empty()
        && trimmed
            .chars()
            .all(|c| c.is_ascii_digit() || matches!(c, '-' | '+' | '.'))
        && trimmed.parse::<f64>().is_ok())
}

fn safe_type(value: &str) -> bool {
    [
        "uuid",
        "text",
        "varchar(255)",
        "integer",
        "bigint",
        "boolean",
        "timestamptz",
        "timestamp",
        "date",
        "numeric(12,2)",
        "jsonb",
        "smallint",
    ]
    .contains(&value)
}

fn compile_entity_sql(entity: &Value, columns: &[Value]) -> Result<String, ApiError> {
    let schema = entity
        .get("target_schema")
        .and_then(Value::as_str)
        .unwrap_or("app");
    let name = entity.get("code").and_then(Value::as_str).unwrap_or("");
    if !safe_identifier(schema) || !safe_identifier(name) || columns.is_empty() {
        return Err(ApiError::Validation(
            "valid schema, entity code and at least one column are required".into(),
        ));
    }
    let mut lines = Vec::new();
    for column in columns {
        let col = column.get("name").and_then(Value::as_str).unwrap_or("");
        let data_type = column
            .get("data_type")
            .and_then(Value::as_str)
            .unwrap_or("");
        if !safe_identifier(col) || !safe_type(data_type) {
            return Err(ApiError::Validation(
                "column name or data type is not allowed".into(),
            ));
        }
        let mut line = format!("    {col} {data_type}");
        if column.get("nullable").and_then(Value::as_bool) == Some(false) {
            line.push_str(" NOT NULL");
        }
        if let Some(default) = column.get("default_value").and_then(Value::as_str)
            && !default.trim().is_empty()
        {
            if !safe_default_value(default) {
                return Err(ApiError::Validation(
                    "column default_value is not an allowed literal (number, boolean, CURRENT_TIMESTAMP, CURRENT_DATE, now() or gen_random_uuid())".into(),
                ));
            }
            line.push_str(&format!(" DEFAULT {}", default.trim()));
        }
        if let (Some(table), Some(target)) = (
            column.get("references_table").and_then(Value::as_str),
            column.get("references_column").and_then(Value::as_str),
        ) && safe_identifier(table)
            && safe_identifier(target)
        {
            line.push_str(&format!(" REFERENCES {table}({target})"));
        }
        lines.push(line);
    }
    let primary: Vec<String> = columns
        .iter()
        .filter(|c| c.get("primary_key").and_then(Value::as_bool) == Some(true))
        .filter_map(|c| c.get("name").and_then(Value::as_str))
        .filter(|n| safe_identifier(n))
        .map(str::to_string)
        .collect();
    if !primary.is_empty() {
        lines.push(format!("    PRIMARY KEY ({})", primary.join(", ")));
    }
    let unique: Vec<String> = columns
        .iter()
        .filter(|c| c.get("is_unique").and_then(Value::as_bool) == Some(true))
        .filter_map(|c| c.get("name").and_then(Value::as_str))
        .filter(|n| safe_identifier(n))
        .map(str::to_string)
        .collect();
    for column in unique {
        lines.push(format!("    UNIQUE ({column})"));
    }
    let mut sql = format!(
        "CREATE SCHEMA IF NOT EXISTS {schema};\nCREATE TABLE IF NOT EXISTS {schema}.{name} (\n{}\n);\n",
        lines.join(",\n")
    );
    for column in columns {
        if column.get("indexed").and_then(Value::as_bool) == Some(true)
            && let Some(col) = column.get("name").and_then(Value::as_str)
            && safe_identifier(col)
        {
            sql.push_str(&format!(
                "CREATE INDEX IF NOT EXISTS idx_{name}_{col} ON {schema}.{name} ({col});\n"
            ));
        }
    }
    Ok(sql)
}

async fn list_entities(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<Value>>>> {
    crate::api::require_platform(&user, &db).await?;
    let rows: Vec<Value> = sqlx::query_scalar(
        r#"SELECT to_jsonb(e) || jsonb_build_object(
                'column_count', (SELECT count(*) FROM shared.entity_columns c WHERE c.entity_id = e.id))
           FROM shared.entity_definitions e ORDER BY e.code"#,
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn create_entity(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<Value>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let (code, name, owner) = (
        str_field(&body, "code").unwrap_or_default(),
        str_field(&body, "name").unwrap_or_default(),
        str_or(&body, "owner", "tenant"),
    );
    let schema = str_or(&body, "target_schema", "app");
    if !safe_identifier(&code)
        || name.is_empty()
        || !safe_identifier(&schema)
        || !["platform", "tenant"].contains(&owner.as_str())
    {
        return Err(ApiError::Validation(
            "code, name, valid target_schema and owner are required".into(),
        ));
    }
    let row = sqlx::query_scalar(
        r#"INSERT INTO shared.entity_definitions
           (code, name, module_code, owner, target_schema, description, version)
           VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING to_jsonb(entity_definitions.*)"#,
    )
    .bind(code.clone())
    .bind(name)
    .bind(str_field(&body, "module_code"))
    .bind(owner)
    .bind(schema)
    .bind(str_or(&body, "description", ""))
    .bind(str_or(&body, "version", "1.0.0"))
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    audit(&db, user.user_id(), "platform.entity.created", &code).await;
    Ok(Json(ApiResponse::new(row)))
}

async fn list_columns(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<Value>>>> {
    crate::api::require_platform(&user, &db).await?;
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(c) FROM shared.entity_columns c WHERE c.entity_id = $1 ORDER BY c.position",
    )
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn add_column(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<Value>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let name = str_field(&body, "name").unwrap_or_default();
    let data_type = str_field(&body, "data_type").unwrap_or_default();
    if !safe_identifier(&name) || !safe_type(&data_type) {
        return Err(ApiError::Validation(
            "column name or data type is not allowed".into(),
        ));
    }
    let locked: bool =
        sqlx::query_scalar("SELECT status <> 'draft' FROM shared.entity_definitions WHERE id = $1")
            .bind(id)
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?
            .ok_or(ApiError::NotFound)?;
    if locked {
        return Err(ApiError::Conflict("entity is no longer a draft".into()));
    }
    let row = sqlx::query_scalar(
        r#"INSERT INTO shared.entity_columns
           (entity_id, name, data_type, nullable, primary_key, is_unique, indexed,
            default_value, references_table, references_column, position)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
           RETURNING to_jsonb(entity_columns.*)"#,
    )
    .bind(id)
    .bind(name)
    .bind(data_type)
    .bind(bool_field(&body, "nullable", true))
    .bind(bool_field(&body, "primary_key", false))
    .bind(bool_field(&body, "is_unique", false))
    .bind(bool_field(&body, "indexed", false))
    .bind(str_field(&body, "default_value"))
    .bind(str_field(&body, "references_table"))
    .bind(str_field(&body, "references_column"))
    .bind(body.get("position").and_then(Value::as_i64).unwrap_or(0) as i32)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}

async fn preview_entity(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let entity: Value =
        sqlx::query_scalar("SELECT to_jsonb(e) FROM shared.entity_definitions e WHERE id = $1")
            .bind(id)
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?
            .ok_or(ApiError::NotFound)?;
    let columns: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(c) FROM shared.entity_columns c WHERE entity_id = $1 ORDER BY position",
    )
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(
        json!({ "sql": compile_entity_sql(&entity, &columns)? }),
    )))
}

async fn generate_entity_migration(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let entity: Value =
        sqlx::query_scalar("SELECT to_jsonb(e) FROM shared.entity_definitions e WHERE id = $1")
            .bind(id)
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?
            .ok_or(ApiError::NotFound)?;
    let columns: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(c) FROM shared.entity_columns c WHERE entity_id = $1 ORDER BY position",
    )
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let sql = compile_entity_sql(&entity, &columns)?;
    let version = format!(
        "studio-{}-{}",
        entity
            .get("code")
            .and_then(Value::as_str)
            .unwrap_or("entity"),
        Utc::now().format("%Y%m%d%H%M%S")
    );
    let row = sqlx::query_scalar(
        r#"INSERT INTO shared.generated_migrations (entity_id, version, sql)
           VALUES ($1,$2,$3) RETURNING to_jsonb(generated_migrations.*)"#,
    )
    .bind(id)
    .bind(&version)
    .bind(&sql)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    audit(&db, user.user_id(), "platform.schema.generated", &version).await;
    Ok(Json(ApiResponse::new(row)))
}

async fn list_schema_migrations(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<Value>>>> {
    crate::api::require_platform(&user, &db).await?;
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(m) FROM shared.generated_migrations m ORDER BY created_at DESC LIMIT 100",
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

/// Applies generated DDL to an explicit target: the platform DB or one named
/// tenant's dedicated server. Never fans out to other tenants implicitly.
async fn apply_entity_migration(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<Value>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let (sql, stage): (String, String) =
        sqlx::query_as("SELECT sql, stage FROM shared.generated_migrations WHERE id = $1")
            .bind(id)
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?
            .ok_or(ApiError::NotFound)?;
    if stage == "applied" {
        return Err(ApiError::Conflict("migration already applied".into()));
    }
    // Only DDL emitted by compile_entity_sql may execute. Reject everything else.
    if !sql.starts_with("CREATE SCHEMA IF NOT EXISTS ")
        || sql.lines().any(|line| {
            let upper = line.trim_start().to_ascii_uppercase();
            upper.starts_with("DROP ")
                || upper.starts_with("DELETE ")
                || upper.starts_with("UPDATE ")
                || upper.starts_with("TRUNCATE ")
                || upper.starts_with("ALTER ")
        })
    {
        return Err(ApiError::Validation("unapproved migration SQL".into()));
    }
    let target = str_or(&body, "target", "platform");
    let tenant_id = body.get("tenant_id").and_then(Value::as_str);
    let (pool, owned) = if target == "platform" {
        (db.clone(), false)
    } else if target == "tenant" {
        let id = tenant_id
            .ok_or_else(|| ApiError::Validation("tenant_id is required".into()))?
            .parse::<Uuid>()
            .map_err(|_| ApiError::Validation("invalid tenant_id".into()))?;
        (hrms_database::pool_for_tenant(&db, id, 2).await?, true)
    } else {
        return Err(ApiError::Validation(
            "target must be platform or tenant".into(),
        ));
    };
    for statement in sql.split(';').map(str::trim).filter(|s| !s.is_empty()) {
        sqlx::query(sqlx::AssertSqlSafe(format!("{statement};")))
            .execute(&pool)
            .await
            .map_err(map_db_error)?;
    }
    if owned {
        pool.close().await;
    }
    let applied = json!({ "target": target, "tenant_id": tenant_id, "at": Utc::now() });
    sqlx::query("UPDATE shared.generated_migrations SET stage='applied', applied_to = applied_to || $2::jsonb WHERE id = $1")
        .bind(id)
        .bind(json!([applied]))
        .execute(&db)
        .await
        .map_err(map_db_error)?;
    audit(&db, user.user_id(), "platform.schema.applied", &target).await;
    Ok(Json(ApiResponse::new(
        json!({ "applied": true, "target": target }),
    )))
}

fn str_field(body: &Value, key: &str) -> Option<String> {
    body.get(key).and_then(Value::as_str).map(str::to_string)
}

fn str_or(body: &Value, key: &str, default: &str) -> String {
    str_field(body, key).unwrap_or_else(|| default.to_string())
}

fn bool_field(body: &Value, key: &str, default: bool) -> bool {
    body.get(key).and_then(Value::as_bool).unwrap_or(default)
}

fn hex_hash(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

/// API identifiers are dotted paths ("leave.apply", seeded in 0023), so they
/// get a wider alphabet than module codes.
fn valid_identifier(identifier: &str) -> bool {
    !identifier.is_empty()
        && identifier.len() <= 128
        && !identifier.starts_with('.')
        && !identifier.ends_with('.')
        && identifier
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
}

fn valid_code(code: &str) -> bool {
    !code.is_empty()
        && code.len() <= 64
        && code
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

async fn audit(db: &Db, actor: Uuid, action: &str, target: &str) {
    let _ = sqlx::query(
        "INSERT INTO shared.platform_audit_logs (actor_id, action, target_type, metadata)
         VALUES ($1, $2, 'module', $3::jsonb)",
    )
    .bind(actor)
    .bind(action)
    .bind(json!({ "target": target }))
    .execute(db)
    .await;
}

// ------------------------------------------------------------ Module Studio

async fn list_modules(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<Value>>>> {
    crate::api::require_platform(&user, &db).await?;
    let rows = sqlx::query(
        r#"SELECT to_jsonb(m) || jsonb_build_object(
                'api_count', (SELECT count(*) FROM shared.api_definitions a WHERE a.module_code = m.code),
                'feature_count', (SELECT count(*) FROM shared.module_features f WHERE f.module_code = m.code),
                'tenant_count', (SELECT count(*) FROM shared.tenant_module_assignments t WHERE t.module_code = m.code),
                'release_stage', (SELECT r.stage FROM shared.module_releases r WHERE r.module_code = m.code
                                  ORDER BY r.created_at DESC LIMIT 1)
           )
           FROM shared.product_modules m ORDER BY m.category, m.name"#,
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let rows: Vec<Value> = rows.into_iter().map(|r| r.get::<Value, _>(0)).collect();
    Ok(Json(ApiResponse::new(rows)))
}

async fn create_module(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<Value>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let code = str_field(&body, "code").unwrap_or_default();
    let name = str_field(&body, "name").unwrap_or_default();
    if !valid_code(&code) || name.is_empty() {
        return Err(ApiError::Validation(
            "code (letters, digits, _ or -) and name are required".into(),
        ));
    }
    let category = str_or(&body, "category", "Custom Modules");
    let row = sqlx::query(
        r#"INSERT INTO shared.product_modules
           (code, name, description, category, icon, module_type, parent_code,
            frontend_route, backend_service, api_namespace, db_ownership,
            dependencies, permissions, version, lifecycle, enabled)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
           RETURNING to_jsonb(product_modules.*)"#,
    )
    .bind(&code)
    .bind(&name)
    .bind(str_or(&body, "description", ""))
    .bind(&category)
    .bind(str_field(&body, "icon"))
    .bind(str_or(&body, "module_type", "domain"))
    .bind(str_field(&body, "parent_code"))
    .bind(str_field(&body, "frontend_route"))
    .bind(str_field(&body, "backend_service"))
    .bind(str_field(&body, "api_namespace"))
    .bind(str_or(&body, "db_ownership", "tenant"))
    // JSON columns: bind the client's value as-is (arrays/objects), not a
    // stringified field — a string here silently stored "" and the
    // entitlement evaluator skipped the module's dependencies forever.
    .bind(
        body.get("dependencies")
            .cloned()
            .unwrap_or_else(|| json!([])),
    )
    .bind(
        body.get("permissions")
            .cloned()
            .unwrap_or_else(|| json!([])),
    )
    .bind(str_or(&body, "version", "0.1.0"))
    .bind("draft")
    .bind(false)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    audit(&db, user.user_id(), "platform.module.created", &code).await;
    Ok(Json(ApiResponse::new(row.get::<Value, _>("to_jsonb"))))
}

async fn module_detail(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(code): Path<String>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM shared.product_modules WHERE code = $1)")
            .bind(&code)
            .fetch_one(&db)
            .await
            .map_err(map_db_error)?;
    if !exists {
        return Err(ApiError::NotFound);
    }
    let module: Value =
        sqlx::query_scalar("SELECT to_jsonb(m) FROM shared.product_modules m WHERE code = $1")
            .bind(&code)
            .fetch_one(&db)
            .await
            .map_err(map_db_error)?;
    let features: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(f) FROM shared.module_features f WHERE module_code = $1 ORDER BY code",
    )
    .bind(&code)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let apis: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(a) FROM shared.api_definitions a WHERE module_code = $1 ORDER BY path",
    )
    .bind(&code)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let tenants: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('tenant_id', t.tenant_id, 'slug', o.slug, 'enabled', t.enabled)
         FROM shared.tenant_module_assignments t
         JOIN org.tenants o ON o.id = t.tenant_id WHERE t.module_code = $1 ORDER BY o.slug",
    )
    .bind(&code)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let releases: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(r) FROM shared.module_releases r WHERE module_code = $1 ORDER BY created_at DESC LIMIT 20",
    )
    .bind(&code)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(json!({
        "module": module,
        "features": features,
        "apis": apis,
        "tenants": tenants,
        "releases": releases,
    }))))
}

/// Marketplace manifest: every declaration a module must carry, composed from
/// the registry tables in one response — identity/version/compatibility,
/// dependencies, migrations (release artifacts + schema migrations), API
/// definitions, frontend route, permissions, navigation, entitlements
/// (plans), tenant configuration (per-tenant limits) and health (owning
/// service registry status + latest release stage).
async fn module_manifest(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(code): Path<String>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let module: Option<Value> =
        sqlx::query_scalar("SELECT to_jsonb(m) FROM shared.product_modules m WHERE code = $1")
            .bind(&code)
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?;
    let module = module.ok_or(ApiError::NotFound)?;
    let backend_service = module["backend_service"]
        .as_str()
        .unwrap_or_default()
        .to_string();

    let apis: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(a) FROM shared.api_definitions a WHERE a.module_code = $1 ORDER BY path, method",
    )
    .bind(&code)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let plans: Vec<Value> = sqlx::query_scalar(
        "SELECT plan, enabled FROM shared.plan_modules WHERE module_code = $1 ORDER BY plan",
    )
    .bind(&code)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let features: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(f) FROM shared.module_features f WHERE f.module_code = $1 ORDER BY code",
    )
    .bind(&code)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let latest_release: Option<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(r) FROM shared.module_releases r WHERE module_code = $1 ORDER BY created_at DESC LIMIT 1",
    )
    .bind(&code)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let service_status: Option<String> = if backend_service.is_empty() {
        None
    } else {
        sqlx::query_scalar("SELECT status FROM shared.service_registry WHERE identifier = $1")
            .bind(&backend_service)
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?
    };
    let tenant_configs: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('tenant_id', tenant_id, 'enabled', enabled, 'limits', limits, 'source', source) \
         FROM shared.tenant_module_assignments WHERE module_code = $1 ORDER BY tenant_id LIMIT 500",
    )
    .bind(&code)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let schema_migrations: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(s) FROM shared.schema_migrations s WHERE s.module_code = $1 ORDER BY created_at DESC LIMIT 20",
    )
    .bind(&code)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)
    .unwrap_or_default();

    Ok(Json(ApiResponse::new(json!({
        "code": code,
        "name": module["name"],
        "version": module["version"],
        "compatibility": { "platform_api": "v1", "lifecycle": module["lifecycle"] },
        "category": module["category"],
        "module_type": module["module_type"],
        "dependencies": module["dependencies"],
        "frontend": { "route": module["frontend_route"], "icon": module["icon"], "parent_code": module["parent_code"] },
        "backend": { "service": backend_service, "api_namespace": module["api_namespace"], "db_ownership": module["db_ownership"] },
        "permissions": module["permissions"],
        "features": features,
        "apis": apis,
        "plans": plans,
        "tenant_configurations": tenant_configs,
        "migrations": {
            "latest_release": latest_release,
            "schema_migrations": schema_migrations,
        },
        "health": {
            "service_status": service_status,
            "lifecycle": module["lifecycle"],
            "enabled_globally": module["enabled"],
        },
        "lifecycle_contract": "DRAFT -> REGISTERED -> VALIDATED -> APPROVED -> PUBLISHED -> ENABLED (per tenant assignment) -> SUSPENDED/DISABLED (assignment off)",
    }))))
}

async fn update_module(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(code): Path<String>,
    Json(body): Json<Value>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let row = sqlx::query_scalar(
        r#"UPDATE shared.product_modules SET
             name = COALESCE($2, name), description = COALESCE($3, description),
             category = COALESCE($4, category), icon = COALESCE($5, icon),
             module_type = COALESCE($6, module_type), parent_code = COALESCE($7, parent_code),
             frontend_route = COALESCE($8, frontend_route), backend_service = COALESCE($9, backend_service),
             api_namespace = COALESCE($10, api_namespace), db_ownership = COALESCE($11, db_ownership),
             dependencies = COALESCE($12, dependencies), permissions = COALESCE($13, permissions),
             version = COALESCE($14, version), enabled = COALESCE($15, enabled)
           WHERE code = $1 RETURNING to_jsonb(product_modules.*)"#,
    )
    .bind(&code)
    .bind(str_field(&body, "name"))
    .bind(str_field(&body, "description"))
    .bind(str_field(&body, "category"))
    .bind(str_field(&body, "icon"))
    .bind(str_field(&body, "module_type"))
    .bind(str_field(&body, "parent_code"))
    .bind(str_field(&body, "frontend_route"))
    .bind(str_field(&body, "backend_service"))
    .bind(str_field(&body, "api_namespace"))
    .bind(str_field(&body, "db_ownership"))
    .bind(body.get("dependencies").cloned())
    .bind(body.get("permissions").cloned())
    .bind(str_field(&body, "version"))
    .bind(body.get("enabled").and_then(Value::as_bool))
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    audit(&db, user.user_id(), "platform.module.updated", &code).await;
    Ok(Json(ApiResponse::new(row)))
}

async fn set_lifecycle(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(code): Path<String>,
    Json(body): Json<Value>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let lifecycle = str_field(&body, "lifecycle").unwrap_or_default();
    let valid = [
        "draft",
        "development",
        "testing",
        "approved",
        "published",
        "active",
        "deployed",
        "deprecated",
        "archived",
    ]
    .contains(&lifecycle.as_str());
    if !valid {
        return Err(ApiError::Validation("invalid lifecycle".into()));
    }
    // Activation requires a validated release; metadata alone is never "implemented".
    if lifecycle == "published" || lifecycle == "active" || lifecycle == "deployed" {
        let verified: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM shared.module_releases
             WHERE module_code = $1 AND stage IN ('validated','tested','published','deployed'))",
        )
        .bind(&code)
        .fetch_one(&db)
        .await
        .map_err(map_db_error)?;
        if !verified {
            return Err(ApiError::Conflict(
                "module cannot be published before a validated release".into(),
            ));
        }
    }
    // Approval sits between validation and publication: the release must be tested.
    if lifecycle == "approved" {
        let tested: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM shared.module_releases
             WHERE module_code = $1 AND stage IN ('tested','published','deployed'))",
        )
        .bind(&code)
        .fetch_one(&db)
        .await
        .map_err(map_db_error)?;
        if !tested {
            return Err(ApiError::Conflict(
                "module cannot be approved before it is tested".into(),
            ));
        }
    }
    // Deployment is only possible after publication.
    if lifecycle == "deployed" {
        let published: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM shared.module_releases
             WHERE module_code = $1 AND stage IN ('published','deployed'))",
        )
        .bind(&code)
        .fetch_one(&db)
        .await
        .map_err(map_db_error)?;
        if !published {
            return Err(ApiError::Conflict(
                "module cannot be deployed before it is published".into(),
            ));
        }
    }
    let row = sqlx::query_scalar(
        "UPDATE shared.product_modules SET lifecycle = $2 WHERE code = $1 RETURNING to_jsonb(product_modules.*)",
    )
    .bind(&code)
    .bind(&lifecycle)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    audit(&db, user.user_id(), "platform.module.lifecycle", &code).await;
    Ok(Json(ApiResponse::new(row)))
}

/// Generates real source scaffolding on disk. Nothing is executed or compiled
/// at request time; publication requires the normal repository CI validation.
async fn generate_scaffold(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(code): Path<String>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let module: Option<(String, String, String, String)> = sqlx::query_as(
        "SELECT name, version, COALESCE(backend_service,''), COALESCE(api_namespace,'') FROM shared.product_modules WHERE code = $1",
    )
    .bind(&code)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let (name, version, service, namespace) = module.ok_or(ApiError::NotFound)?;
    if service.is_empty() || namespace.is_empty() {
        return Err(ApiError::Validation(
            "backend_service and api_namespace are required before generation".into(),
        ));
    }
    let root =
        std::env::var("MODULE_SCAFFOLD_DIR").unwrap_or_else(|_| "generated/modules".to_string());
    let dir = std::path::PathBuf::from(&root).join(&code);
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|_| ApiError::Internal)?;
    let rust = format!(
        r#"// Generated by MyHRMSAdmin Module Studio for '{code}' v{version}.
 // Integrate by adding `mod {code};` and `.merge({code}::router())` to the
 // '{service}' service, then run cargo fmt, cargo clippy and cargo test.
 // Register the '{code}.view' / '{code}.create' permissions for tenant roles.
 // Persistence targets the `{code}_items` table in the tenant's own database;
 // the tenant Db extension is swapped in by tenant_db_middleware.
use axum::extract::Extension;
use axum::routing::get;
use axum::{{Json, Router}};
use hrms_common::{{ApiResponse, ApiResult}};
use hrms_database::{{Db, map_db_error}};
use hrms_security::{{AuthUser, require}};
use serde::{{Deserialize, Serialize}};
use uuid::Uuid;

#[derive(Serialize, sqlx::FromRow)]
pub struct Item {{
    pub id: Uuid,
    pub name: String,
}}

#[derive(Deserialize)]
pub struct CreateItem {{
    pub name: String,
}}

pub fn router() -> Router {{
    Router::new().route("{namespace}/items", get(list).post(create))
}}

async fn list(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<Item>>>> {{
    require(&user, "{code}.view")?;
    let rows = sqlx::query_as::<_, Item>(
        "SELECT id, name FROM {code}_items WHERE tenant_id = $1 ORDER BY created_at DESC",
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}}

async fn create(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateItem>,
) -> ApiResult<Json<ApiResponse<Item>>> {{
    require(&user, "{code}.create")?;
    let row = sqlx::query_as::<_, Item>(
        "INSERT INTO {code}_items (tenant_id, name) VALUES ($1, $2) RETURNING id, name",
    )
    .bind(user.tenant_id())
    .bind(&body.name)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}}

#[cfg(test)]
mod tests {{
    use super::*;

    #[test]
    fn scaffold_compiles() {{
        let _ = router();
    }}
}}

"#
    );
    let page = format!(
        r##""use client";

 // Generated by MyHRMSAdmin Module Studio for '{code}'.
 // Place under apps/web/src/modules/{code}/components/{code}-view.tsx and
 // register the route in navigation after validation. Data comes from the
 // generated '{namespace}/items' endpoints; swap fetch for typed api-client
 // hooks once the endpoints are added to packages/api-client.
import {{ useCallback, useEffect, useState }} from "react";
import {{ Button }} from "@workspace/ui/components/base/buttons/button";
import {{ Input }} from "@workspace/ui/components/base/input/input";
import {{ useAuth }} from "@/stores/auth-store";

interface Item {{ id: string; name: string }}

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8080";

export function {code}View() {{
  const token = useAuth((state) => state.accessToken);
  const [items, setItems] = useState<Item[]>([]);
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const headers = useCallback(
    () => ({{ "content-type": "application/json", authorization: `Bearer ${{token ?? ""}}` }}),
    [token],
  );

  const load = useCallback(async () => {{
    setLoading(true);
    setError(null);
    try {{
      const response = await fetch(`${{API_BASE}}{namespace}/items`, {{ headers: headers() }});
      if (!response.ok) throw new Error(`Request failed (${{response.status}})`);
      const payload = await response.json();
      setItems(payload.data ?? []);
    }} catch (err) {{
      setError(err instanceof Error ? err.message : "Unable to load items");
    }} finally {{
      setLoading(false);
    }}
  }}, [headers]);

  useEffect(() => {{ void load(); }}, [load]);

  async function create() {{
    setSaving(true);
    setError(null);
    try {{
      const response = await fetch(`${{API_BASE}}{namespace}/items`, {{
        method: "POST",
        headers: headers(),
        body: JSON.stringify({{ name }}),
      }});
      if (!response.ok) throw new Error(`Request failed (${{response.status}})`);
      setName("");
      await load();
    }} catch (err) {{
      setError(err instanceof Error ? err.message : "Unable to create item");
    }} finally {{
      setSaving(false);
    }}
  }}

  return (
    <section aria-label="{name}" className="flex flex-col gap-4">
      <h1>{name}</h1>
      {{error && <p role="alert">{{error}}</p>}}
      <form
        className="flex gap-2"
        onSubmit={{(event) => {{ event.preventDefault(); void create(); }}}}
      >
        <Input label="Name" value={{name}} onChange={{setName}} />
        <Button type="submit" disabled={{saving || !name.trim()}}>
          {{saving ? "Saving…" : "Create"}}
        </Button>
      </form>
      {{loading ? (
        <p>Loading…</p>
      ) : items.length === 0 ? (
        <p>No items yet.</p>
      ) : (
        <ul>
          {{items.map((item) => (
            <li key={{item.id}}>{{item.name}}</li>
          ))}}
        </ul>
      )}}
    </section>
  );
}}
"##
    );
    let migration = format!(
        "-- Generated migration template for module {code} (v{version}).\n\
         -- Tenant-owned tables belong in each tenant's dedicated database.\n\
         CREATE TABLE IF NOT EXISTS {code}_items (\n\
             id uuid PRIMARY KEY DEFAULT gen_random_uuid(),\n\
             tenant_id uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,\n\
             name text NOT NULL,\n\
             created_at timestamptz NOT NULL DEFAULT now()\n\
         );\n\
         CREATE INDEX IF NOT EXISTS {code}_items_tenant_idx\n\
             ON {code}_items (tenant_id, created_at DESC);\n"
    );
    let rust_path = dir.join("mod.rs");
    let page_path = dir.join("page.tsx");
    let migration_path = dir.join("migration.sql");
    tokio::fs::write(&rust_path, &rust)
        .await
        .map_err(|_| ApiError::Internal)?;
    // Emit formatted code so the rustfmt --check validation gate passes on
    // first use; validation still re-checks the exact bytes that were hashed.
    let _ = tokio::process::Command::new("rustfmt")
        .args(["--edition", "2024"])
        .arg(&rust_path)
        .output()
        .await;
    tokio::fs::write(&page_path, page)
        .await
        .map_err(|_| ApiError::Internal)?;
    tokio::fs::write(&migration_path, migration)
        .await
        .map_err(|_| ApiError::Internal)?;
    let mut artifacts = Vec::new();
    for path in [&rust_path, &page_path, &migration_path] {
        let content = tokio::fs::read(path)
            .await
            .map_err(|_| ApiError::Internal)?;
        let digest = hex_hash(&content);
        artifacts.push(json!({ "path": path.to_string_lossy(), "hash": digest }));
    }
    let release: Value = sqlx::query_scalar(
        r#"INSERT INTO shared.module_releases (module_code, version, stage, notes, artifacts)
           VALUES ($1, $2, 'generated', 'Scaffold written to repository; validation required',
                   $3::jsonb) RETURNING to_jsonb(module_releases.*)"#,
    )
    .bind(&code)
    .bind(&version)
    .bind(json!(artifacts))
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    audit(&db, user.user_id(), "platform.module.generated", &code).await;
    Ok(Json(ApiResponse::new(release)))
}

// ------------------------------------------------------------ Release validation

/// Manifest for the throwaway crate used to compile generated code. The crate
/// name is the only difference between module and API generation.
fn validation_manifest(backend: &std::path::Path, package_name: &str) -> String {
    let shared = backend.join("shared");
    format!(
        "[package]\nname = \"{package_name}\"\nversion = \"0.1.0\"\nedition = \"2024\"\n\n\
         [workspace]\n\n\
         [dependencies]\naxum = \"0.8\"\nserde = {{ version = \"1\", features = [\"derive\"] }}\n\
         sqlx = {{ version = \"0.9\", features = [\"runtime-tokio\", \"postgres\", \"uuid\", \"chrono\", \"migrate\", \"rust_decimal\", \"macros\"] }}\n\
         uuid = {{ version = \"1\", features = [\"v4\", \"serde\"] }}\n\
         hrms-common = {{ path = \"{}\" }}\n\
         hrms-database = {{ path = \"{}\" }}\n\
         hrms-security = {{ path = \"{}\" }}\n",
        shared.join("common").to_string_lossy().replace('\\', "/"),
        shared.join("database").to_string_lossy().replace('\\', "/"),
        shared.join("security").to_string_lossy().replace('\\', "/"),
    )
}

/// Compiles a generated artifact in isolation. Returns cargo's combined
/// output on success, or the formatted error text on failure.
async fn cargo_check_generated(dir: &std::path::Path) -> Result<String, String> {
    let target = std::env::current_dir()
        .map_err(|e| e.to_string())?
        .join("target")
        .join("generated-validation");
    let output = tokio::process::Command::new("cargo")
        .args(["check"])
        .current_dir(dir)
        .env("CARGO_TARGET_DIR", target)
        .output()
        .await
        .map_err(|e| e.to_string())?;
    let mut text = String::from_utf8_lossy(&output.stdout).to_string();
    text.push_str(&String::from_utf8_lossy(&output.stderr));
    if output.status.success() {
        Ok(text)
    } else {
        Err(text)
    }
}

fn scaffold_root() -> std::path::PathBuf {
    std::path::PathBuf::from(
        std::env::var("MODULE_SCAFFOLD_DIR").unwrap_or_else(|_| "generated/modules".into()),
    )
}

async fn latest_release(db: &Db, code: &str) -> ApiResult<(Uuid, String, Value)> {
    let row: Option<(Uuid, String, Value)> = sqlx::query_as(
        "SELECT id, stage, artifacts FROM shared.module_releases
         WHERE module_code = $1 ORDER BY created_at DESC LIMIT 1",
    )
    .bind(code)
    .fetch_optional(db)
    .await
    .map_err(map_db_error)?;
    row.ok_or(ApiError::NotFound)
}

/// Recreates an isolated validation crate from the generated Rust artifact and
/// runs real rustfmt/cargo commands. No untrusted file is compiled: artifacts
/// are hash-checked against what the generator wrote.
async fn prepare_validation_crate(
    db: &Db,
    code: &str,
) -> ApiResult<(Uuid, std::path::PathBuf, std::path::PathBuf)> {
    let (release_id, stage, artifacts) = latest_release(db, code).await?;
    if stage != "generated" && stage != "validated" && stage != "tested" {
        return Err(ApiError::Conflict(format!(
            "release stage '{stage}' cannot be validated"
        )));
    }
    let items: Vec<(String, String)> = artifacts
        .as_array()
        .map(|array| {
            array
                .iter()
                .filter_map(|item| {
                    let path = item.get("path")?.as_str()?.to_string();
                    let hash = item.get("hash")?.as_str()?.to_string();
                    Some((path, hash))
                })
                .collect()
        })
        .unwrap_or_default();
    let rust = items
        .iter()
        .find(|(path, _)| path.ends_with("mod.rs"))
        .ok_or_else(|| ApiError::Conflict("release has no Rust artifact".into()))?;
    let content = tokio::fs::read(&rust.0)
        .await
        .map_err(|_| ApiError::Conflict("generated artifact is missing".into()))?;
    if hex_hash(&content) != rust.1 {
        return Err(ApiError::Conflict(
            "generated artifact was modified; regenerate it".into(),
        ));
    }
    let backend = std::env::current_dir().map_err(|_| ApiError::Internal)?;
    let crate_dir = scaffold_root()
        .parent()
        .unwrap_or(std::path::Path::new("."))
        .join("validation")
        .join(code);
    tokio::fs::create_dir_all(crate_dir.join("src"))
        .await
        .map_err(|_| ApiError::Internal)?;
    let manifest = validation_manifest(&backend, &format!("hrms_generated_{code}"));
    tokio::fs::write(crate_dir.join("Cargo.toml"), manifest)
        .await
        .map_err(|_| ApiError::Internal)?;
    let rust_abs = std::fs::canonicalize(&rust.0).unwrap_or_else(|_| backend.join(&rust.0));
    tokio::fs::write(
        crate_dir.join("src/lib.rs"),
        format!(
            "include!(\"{}\");\n",
            rust_abs.to_string_lossy().replace('\\', "/")
        ),
    )
    .await
    .map_err(|_| ApiError::Internal)?;
    Ok((release_id, crate_dir, std::path::PathBuf::from(&rust.0)))
}

async fn run_check(
    db: &Db,
    release_id: Uuid,
    check_type: &str,
    args: &[&str],
    dir: &std::path::Path,
) -> ApiResult<String> {
    let target = std::env::current_dir()
        .unwrap_or_default()
        .join("target")
        .join("generated-validation");
    let output = tokio::process::Command::new("cargo")
        .args(args)
        .current_dir(dir)
        .env("CARGO_TARGET_DIR", target)
        .output()
        .await
        .map_err(|_| ApiError::Internal)?;
    let ok = output.status.success();
    let mut text = String::from_utf8_lossy(&output.stdout).to_string();
    text.push_str(&String::from_utf8_lossy(&output.stderr));
    let _ = sqlx::query(
        "INSERT INTO shared.platform_release_checks (release_id, check_type, status, output)
         VALUES ($1,$2,$3,$4)",
    )
    .bind(release_id)
    .bind(check_type)
    .bind(if ok { "passed" } else { "failed" })
    .bind(&text)
    .execute(db)
    .await;
    if ok {
        Ok(text)
    } else {
        Err(ApiError::Validation(format!(
            "{} failed: {}",
            check_type,
            text.chars().take(1200).collect::<String>()
        )))
    }
}

async fn validate_scaffold(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(code): Path<String>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let (release_id, dir, rust_path) = prepare_validation_crate(&db, &code).await?;
    let format = tokio::process::Command::new("rustfmt")
        .arg("--edition")
        .arg("2024")
        .arg("--check")
        .arg(&rust_path)
        .output()
        .await
        .map_err(|_| ApiError::Internal)?;
    let mut format_text = String::from_utf8_lossy(&format.stdout).to_string();
    format_text.push_str(&String::from_utf8_lossy(&format.stderr));
    let _ = sqlx::query(
        "INSERT INTO shared.platform_release_checks (release_id, check_type, status, output)
         VALUES ($1,'format',$2,$3)",
    )
    .bind(release_id)
    .bind(if format.status.success() {
        "passed"
    } else {
        "failed"
    })
    .bind(&format_text)
    .execute(&db)
    .await;
    if !format.status.success() {
        return Err(ApiError::Validation(format!(
            "rustfmt check failed: {}",
            format_text.chars().take(1200).collect::<String>()
        )));
    }
    let compile = run_check(&db, release_id, "compile", &["check"], &dir).await?;
    sqlx::query(
        "UPDATE shared.module_releases
         SET stage='validated', validation_log=$2 WHERE id=$1",
    )
    .bind(release_id)
    .bind(format!(
        "format: ok\ncompile: {}",
        compile.chars().take(400).collect::<String>()
    ))
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    audit(&db, user.user_id(), "platform.module.validated", &code).await;
    Ok(Json(ApiResponse::new(json!({ "stage": "validated" }))))
}

async fn test_scaffold(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(code): Path<String>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let (release_id, stage, _) = latest_release(&db, &code).await?;
    if stage != "validated" && stage != "tested" {
        return Err(ApiError::Conflict(
            "module must be validated before testing".into(),
        ));
    }
    let dir = scaffold_root()
        .parent()
        .unwrap_or(std::path::Path::new("."))
        .join("validation")
        .join(&code);
    run_check(&db, release_id, "test", &["test"], &dir).await?;
    sqlx::query("UPDATE shared.module_releases SET stage='tested' WHERE id=$1")
        .bind(release_id)
        .execute(&db)
        .await
        .map_err(map_db_error)?;
    audit(&db, user.user_id(), "platform.module.tested", &code).await;
    Ok(Json(ApiResponse::new(json!({ "stage": "tested" }))))
}

async fn publish_module(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(code): Path<String>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    // Publication is the APPROVED step of DRAFT→GENERATED→VALIDATED→TESTED→
    // APPROVED→PUBLISHED→DEPLOYED: the lifecycle must already say approved.
    let lifecycle: Option<String> =
        sqlx::query_scalar("SELECT lifecycle FROM shared.product_modules WHERE code = $1")
            .bind(&code)
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?;
    let lifecycle = lifecycle.ok_or(ApiError::NotFound)?;
    if lifecycle != "approved" {
        return Err(ApiError::Conflict(
            "module must be approved before publication (set lifecycle to approved first)".into(),
        ));
    }
    let (release_id, stage, _) = latest_release(&db, &code).await?;
    if !["tested", "published", "deployed"].contains(&stage.as_str()) {
        return Err(ApiError::Conflict(
            "module must be validated and tested before publication".into(),
        ));
    }
    sqlx::query("UPDATE shared.module_releases SET stage='published' WHERE id=$1")
        .bind(release_id)
        .execute(&db)
        .await
        .map_err(map_db_error)?;
    let row = sqlx::query_scalar(
        "UPDATE shared.product_modules SET lifecycle='published', enabled=true
         WHERE code=$1 RETURNING to_jsonb(product_modules.*)",
    )
    .bind(&code)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    audit(&db, user.user_id(), "platform.module.published", &code).await;
    Ok(Json(ApiResponse::new(row)))
}

// ------------------------------------------------------------ API Studio

async fn list_apis(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<Value>>>> {
    crate::api::require_platform(&user, &db).await?;
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(a) FROM shared.api_definitions a ORDER BY service, path",
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

/// The registry rendered as one OpenAPI document: a real artefact generated
/// from stored definitions rather than a hand-written catalogue.
async fn api_openapi_registry(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(a) FROM shared.api_definitions a ORDER BY path, method",
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(build_registry_openapi(rows))))
}

fn build_registry_openapi(rows: Vec<Value>) -> Value {
    let mut paths: std::collections::BTreeMap<String, serde_json::Map<String, Value>> =
        std::collections::BTreeMap::new();
    for row in rows {
        let path = row.get("path").and_then(Value::as_str).unwrap_or_default();
        if path.is_empty() {
            continue;
        }
        let method = row
            .get("method")
            .and_then(Value::as_str)
            .unwrap_or("GET")
            .to_lowercase();
        let status = row
            .get("status")
            .and_then(Value::as_str)
            .unwrap_or("active");
        let auth_required = row
            .get("auth_required")
            .and_then(Value::as_bool)
            .unwrap_or(true);
        let schema = |key: &str| match row.get(key) {
            Some(value) if value.as_object().is_some_and(|object| !object.is_empty()) => {
                value.clone()
            }
            _ => json!({ "type": "object" }),
        };
        let mut operation = json!({
            "operationId": row.get("identifier").cloned().unwrap_or(Value::Null),
            "summary": row.get("name").cloned().unwrap_or(Value::Null),
            "description": row.get("description").cloned().unwrap_or_else(|| json!("")),
            "tags": [row.get("service").and_then(Value::as_str).unwrap_or("platform")],
            "deprecated": status == "deprecated",
            "security": if auth_required { json!([{ "bearerAuth": [] }]) } else { json!([]) },
            "responses": {
                "200": {
                    "description": "Success",
                    "content": { "application/json": { "schema": schema("response_schema") } }
                }
            },
        });
        if let Some(object) = operation.as_object_mut() {
            for (key, source) in [
                ("x-permission", "permission"),
                ("x-module", "module_code"),
                ("x-tenant-scope", "tenant_scope"),
                ("x-version", "version"),
                ("x-rate-limit", "rate_limit"),
            ] {
                if let Some(value) = row.get(source).filter(|value| !value.is_null()) {
                    object.insert(key.to_string(), value.clone());
                }
            }
            if method != "get" {
                object.insert(
                    "requestBody".to_string(),
                    json!({
                        "content": { "application/json": { "schema": schema("request_schema") } }
                    }),
                );
            }
        }
        paths
            .entry(path.to_string())
            .or_default()
            .insert(method, operation);
    }
    json!({
        "openapi": "3.1.0",
        "info": {
            "title": "MyHRMS API registry",
            "version": "1.0.0",
            "description": "Generated from shared.api_definitions; implementations live in the owning services."
        },
        "components": {
            "securitySchemes": {
                "bearerAuth": { "type": "http", "scheme": "bearer", "bearerFormat": "JWT" }
            }
        },
        "paths": paths,
    })
}

async fn create_api(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<Value>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let identifier = str_field(&body, "identifier").unwrap_or_default();
    let name = str_field(&body, "name").unwrap_or_default();
    let method = str_or(&body, "method", "GET");
    let path = str_field(&body, "path").unwrap_or_default();
    let service = str_field(&body, "service").unwrap_or_default();
    if !valid_identifier(&identifier)
        || name.is_empty()
        || !path.starts_with('/')
        || service.is_empty()
        || !["GET", "POST", "PUT", "PATCH", "DELETE"].contains(&method.as_str())
    {
        return Err(ApiError::Validation(
            "identifier, name, service and a path beginning with / are required; method must be GET/POST/PUT/PATCH/DELETE".into(),
        ));
    }
    let row = sqlx::query_scalar(
        r#"INSERT INTO shared.api_definitions
           (identifier, name, method, path, description, service, module_code, version,
            auth_required, permission, tenant_scope, request_schema, response_schema, rate_limit, status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
           RETURNING to_jsonb(api_definitions.*)"#,
    )
    .bind(identifier.clone())
    .bind(name)
    .bind(&method)
    .bind(path)
    .bind(str_or(&body, "description", ""))
    .bind(service)
    .bind(str_field(&body, "module_code"))
    .bind(str_or(&body, "version", "1.0.0"))
    .bind(bool_field(&body, "auth_required", true))
    .bind(str_field(&body, "permission"))
    .bind(str_or(&body, "tenant_scope", "tenant"))
    .bind(body.get("request_schema").cloned().unwrap_or(json!({})))
    .bind(body.get("response_schema").cloned().unwrap_or(json!({})))
    .bind(body.get("rate_limit").and_then(Value::as_i64).map(|v| v as i32))
    // A definition is never born active: activation requires a successful
    // recorded test call (enforced in update_api).
    .bind("draft")
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    audit(&db, user.user_id(), "platform.api.created", &identifier).await;
    Ok(Json(ApiResponse::new(row)))
}

async fn update_api(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<Value>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    if str_field(&body, "status").as_deref() == Some("active") {
        let tested: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM shared.api_metrics
             WHERE api_id = $1 AND status_code BETWEEN 200 AND 299)",
        )
        .bind(id)
        .fetch_one(&db)
        .await
        .map_err(map_db_error)?;
        if !tested {
            return Err(ApiError::Conflict(
                "an API can only be activated after a successful test call".into(),
            ));
        }
    }
    let row = sqlx::query_scalar(
        r#"UPDATE shared.api_definitions SET
             name = COALESCE($2,name), description = COALESCE($3,description),
             permission = COALESCE($4,permission), rate_limit = COALESCE($5,rate_limit),
             status = COALESCE($6,status), version = COALESCE($7,version), updated_at = now()
           WHERE id = $1 RETURNING to_jsonb(api_definitions.*)"#,
    )
    .bind(id)
    .bind(str_field(&body, "name"))
    .bind(str_field(&body, "description"))
    .bind(str_field(&body, "permission"))
    .bind(
        body.get("rate_limit")
            .and_then(Value::as_i64)
            .map(|v| v as i32),
    )
    .bind(str_field(&body, "status"))
    .bind(str_field(&body, "version"))
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(row)))
}

/// Server-side API test console. The caller's bearer token is forwarded to the
/// gateway; no service secrets are returned to the browser or written to logs.
async fn test_api(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let (path, method): (String, String) =
        sqlx::query_as("SELECT path, method FROM shared.api_definitions WHERE id = $1")
            .bind(id)
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?
            .ok_or(ApiError::NotFound)?;
    let path = str_field(&body, "path").unwrap_or(path);
    let method = str_field(&body, "method").unwrap_or(method);
    if !path.starts_with('/') || path.contains("//") {
        return Err(ApiError::Validation("invalid path".into()));
    }
    let base = std::env::var("PLATFORM_API_TEST_BASE")
        .unwrap_or_else(|_| "http://localhost:8080".to_string());
    let token = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let started = std::time::Instant::now();
    // Never follow redirects: a redirect could bounce the probe (which carries
    // the caller's bearer token) to an unintended host. Report it instead.
    let http = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|_| ApiError::Internal)?;
    let mut request = http
        .request(
            method
                .parse()
                .map_err(|_| ApiError::Validation("invalid method".into()))?,
            format!("{base}{path}"),
        )
        .header("authorization", token);
    if let Some(json_body) = body.get("body") {
        request = request.json(json_body);
    }
    let response = request.send().await.map_err(|e| {
        tracing::warn!(error = %e, "platform API test failed");
        ApiError::Internal
    })?;
    let duration = started.elapsed().as_millis() as i32;
    let status = response.status().as_u16() as i32;
    let text = response.text().await.unwrap_or_default();
    let parsed: Value = serde_json::from_str(&text).unwrap_or_else(|_| json!({ "body": text }));
    let _ = sqlx::query(
        "INSERT INTO shared.api_metrics (api_id, tenant_id, status_code, duration_ms) VALUES ($1,$2,$3,$4)",
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(status)
    .bind(duration)
    .execute(&db)
    .await;
    Ok(Json(ApiResponse::new(json!({
        "status": status,
        "duration_ms": duration,
        "body": parsed,
    }))))
}

// ------------------------------------------------------------ API generation

/// Tenant table backing a generated API, derived from the last static path
/// segment ("/api/v1/leave/applications" -> "applications").
fn api_table_for_path(path: &str) -> Option<String> {
    // Ignore the "/api/v1" prefix so "/api/v1/{id}" has no static segment.
    let rest = path.strip_prefix("/api/v1/").unwrap_or(path);
    let segment = rest
        .split('/')
        .rev()
        .find(|s| !s.is_empty() && !s.starts_with('{'))?;
    let cleaned: String = segment
        .chars()
        .map(|c| {
            let c = c.to_ascii_lowercase();
            if c.is_ascii_alphanumeric() || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let cleaned = cleaned.trim_matches('_');
    if cleaned.is_empty() || cleaned.chars().next().is_some_and(|c| c.is_ascii_digit()) {
        return None;
    }
    Some(cleaned.to_string())
}

/// Builds (axum routing fn, handler fn) for one generated endpoint. Handlers
/// are tenant-scoped: the tenant id always comes from the signed token.
fn api_handler_parts(
    method: &str,
    table: &str,
    has_id: bool,
    permission: &str,
) -> ApiResult<(&'static str, String)> {
    let permission_check = if permission.is_empty() {
        String::new()
    } else {
        format!("require(&user, \"{permission}\")?;\n    ")
    };
    let path_arg = if has_id {
        ", Path(item_id): Path<Uuid>"
    } else {
        ""
    };
    let handler = match method {
        "GET" if has_id => format!(
            r#"async fn handler(
    user: AuthUser,
    Extension(db): Extension<Db>{path_arg},
) -> ApiResult<Json<ApiResponse<Item>>> {{
    {permission_check}let row = sqlx::query_as::<_, Item>(
        "SELECT id, name FROM {table} WHERE tenant_id = $1 AND id = $2",
    )
    .bind(user.tenant_id())
    .bind(item_id)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(row)))
}}"#
        ),
        "GET" => format!(
            r#"async fn handler(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<Item>>>> {{
    {permission_check}let rows = sqlx::query_as::<_, Item>(
        "SELECT id, name FROM {table} WHERE tenant_id = $1 ORDER BY created_at DESC",
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}}"#
        ),
        "POST" => format!(
            r#"async fn handler(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateItem>,
) -> ApiResult<Json<ApiResponse<Item>>> {{
    {permission_check}let row = sqlx::query_as::<_, Item>(
        "INSERT INTO {table} (tenant_id, name) VALUES ($1, $2) RETURNING id, name",
    )
    .bind(user.tenant_id())
    .bind(&body.name)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}}"#
        ),
        "PUT" | "PATCH" if has_id => format!(
            r#"async fn handler(
    user: AuthUser,
    Extension(db): Extension<Db>{path_arg},
    Json(body): Json<CreateItem>,
) -> ApiResult<Json<ApiResponse<Item>>> {{
    {permission_check}let row = sqlx::query_as::<_, Item>(
        "UPDATE {table} SET name = $3 WHERE tenant_id = $1 AND id = $2 RETURNING id, name",
    )
    .bind(user.tenant_id())
    .bind(item_id)
    .bind(&body.name)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(row)))
}}"#
        ),
        "DELETE" if has_id => format!(
            r#"async fn handler(
    user: AuthUser,
    Extension(db): Extension<Db>{path_arg},
) -> ApiResult<Json<ApiResponse<DeleteResult>>> {{
    {permission_check}let deleted = sqlx::query(
        "DELETE FROM {table} WHERE tenant_id = $1 AND id = $2",
    )
    .bind(user.tenant_id())
    .bind(item_id)
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    if deleted.rows_affected() == 0 {{
        return Err(ApiError::NotFound);
    }}
    Ok(Json(ApiResponse::new(DeleteResult {{
        id: item_id,
        deleted: true,
    }})))
}}"#
        ),
        "PUT" | "PATCH" | "DELETE" => {
            return Err(ApiError::Validation(format!(
                "{method} generation requires an {{id}} path parameter"
            )));
        }
        other => {
            return Err(ApiError::Validation(format!(
                "unsupported method for generation: {other}"
            )));
        }
    };
    let route_fn = match method {
        "GET" => "get",
        "POST" => "post",
        "PUT" => "put",
        "PATCH" => "patch",
        _ => "delete",
    };
    Ok((route_fn, handler))
}

/// Generates a compilable, tenant-scoped Rust handler for one API definition
/// plus its migration and OpenAPI fragment. The handler must pass
/// `cargo check` in an isolated crate before artifacts are recorded, and the
/// definition stays `draft` until a recorded test call succeeds (update_api).
async fn generate_api(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let def: Option<Value> =
        sqlx::query_scalar("SELECT to_jsonb(a) FROM shared.api_definitions a WHERE a.id = $1")
            .bind(id)
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?;
    let def = def.ok_or(ApiError::NotFound)?;
    let identifier = def["identifier"].as_str().unwrap_or_default().to_string();
    let method = def["method"].as_str().unwrap_or("GET").to_ascii_uppercase();
    let path = def["path"].as_str().unwrap_or_default().to_string();
    let service = def["service"].as_str().unwrap_or_default().to_string();
    let permission = def["permission"].as_str().unwrap_or("").to_string();
    if !def["auth_required"].as_bool().unwrap_or(true) {
        return Err(ApiError::Validation(
            "generation requires an authenticated API; public APIs are hand-written in the owning service".into(),
        ));
    }
    // Generated handlers must always carry a permission check: a blank or
    // malformed permission code would otherwise emit an authenticated-only
    // (or injectable) handler.
    if permission.trim().is_empty()
        || !permission.chars().all(|c| {
            c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '_' | '.' | '-' | '*')
        })
    {
        return Err(ApiError::Validation(
            "a valid permission code is required to generate a handler".into(),
        ));
    }
    let table = api_table_for_path(&path)
        .ok_or_else(|| ApiError::Validation("cannot derive a table name from the path".into()))?;
    let has_id = path.contains("{id}");
    let (route_fn, handler) = api_handler_parts(&method, &table, has_id, &permission)?;
    let path_import = if has_id { ", Path" } else { "" };
    let rust = format!(
        r#"// Generated by MyHRMSAdmin API Studio for '{identifier}' ({method} {path}).
// Integrate into the '{service}' service: add `mod api_{table};` and
// `.merge(api_{table}::router())`, apply migration.sql in tenant databases,
// then run cargo fmt, cargo clippy and cargo test before activating.
use axum::extract::{{Extension{path_import}}};
use axum::routing::{route_fn};
use axum::{{Json, Router}};
use hrms_common::{{ApiError, ApiResponse, ApiResult}};
use hrms_database::{{Db, map_db_error}};
use hrms_security::{{AuthUser, require}};
use serde::{{Deserialize, Serialize}};
use uuid::Uuid;

#[derive(Serialize, sqlx::FromRow)]
pub struct Item {{
    pub id: Uuid,
    pub name: String,
}}

#[derive(Deserialize)]
pub struct CreateItem {{
    pub name: String,
}}

#[derive(Serialize)]
pub struct DeleteResult {{
    pub id: Uuid,
    pub deleted: bool,
}}

pub fn router() -> Router {{
    Router::new().route("{path}", {route_fn}(handler))
}}

{handler}
"#
    );
    let migration = format!(
        "-- Generated for API {identifier} ({method} {path}).\n\
         -- Tenant-owned: apply in each tenant's dedicated database.\n\
         CREATE TABLE IF NOT EXISTS {table} (\n\
             id uuid PRIMARY KEY DEFAULT gen_random_uuid(),\n\
             tenant_id uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,\n\
             name text NOT NULL,\n\
             created_at timestamptz NOT NULL DEFAULT now()\n\
         );\n\
         CREATE INDEX IF NOT EXISTS {table}_tenant_idx ON {table} (tenant_id, created_at DESC);\n"
    );
    let openapi = serde_json::to_string_pretty(&build_registry_openapi(vec![def.clone()]))
        .map_err(|_| ApiError::Internal)?;
    let sanitized: String = identifier
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() {
                c.to_ascii_lowercase()
            } else {
                '_'
            }
        })
        .collect();
    let dir = scaffold_root().join("apis").join(&sanitized);
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|_| ApiError::Internal)?;
    let handler_path = dir.join("handler.rs");
    let migration_path = dir.join("migration.sql");
    let openapi_path = dir.join("openapi.json");
    tokio::fs::write(&handler_path, &rust)
        .await
        .map_err(|_| ApiError::Internal)?;
    let _ = tokio::process::Command::new("rustfmt")
        .args(["--edition", "2024"])
        .arg(&handler_path)
        .output()
        .await;
    tokio::fs::write(&migration_path, &migration)
        .await
        .map_err(|_| ApiError::Internal)?;
    tokio::fs::write(&openapi_path, &openapi)
        .await
        .map_err(|_| ApiError::Internal)?;

    // Compile-check before recording anything: broken code is never "generated".
    let backend = std::env::current_dir().map_err(|_| ApiError::Internal)?;
    let crate_dir = scaffold_root()
        .parent()
        .unwrap_or(std::path::Path::new("."))
        .join("api-validation")
        .join(&sanitized);
    tokio::fs::create_dir_all(crate_dir.join("src"))
        .await
        .map_err(|_| ApiError::Internal)?;
    tokio::fs::write(
        crate_dir.join("Cargo.toml"),
        validation_manifest(&backend, &format!("hrms_generated_api_{sanitized}")),
    )
    .await
    .map_err(|_| ApiError::Internal)?;
    let handler_abs =
        std::fs::canonicalize(&handler_path).unwrap_or_else(|_| backend.join(&handler_path));
    tokio::fs::write(
        crate_dir.join("src/lib.rs"),
        format!(
            "include!(\"{}\");\n",
            handler_abs.to_string_lossy().replace('\\', "/")
        ),
    )
    .await
    .map_err(|_| ApiError::Internal)?;
    if let Err(text) = cargo_check_generated(&crate_dir).await {
        return Err(ApiError::Validation(format!(
            "generated handler does not compile: {}",
            text.chars().take(1200).collect::<String>()
        )));
    }

    let mut artifacts = Vec::new();
    for path in [&handler_path, &migration_path, &openapi_path] {
        let content = tokio::fs::read(path)
            .await
            .map_err(|_| ApiError::Internal)?;
        artifacts.push(json!({ "path": path.to_string_lossy(), "hash": hex_hash(&content) }));
    }
    let row: Value = sqlx::query_scalar(
        "UPDATE shared.api_definitions SET artifacts = $2, generated_at = now(), updated_at = now() \
         WHERE id = $1 RETURNING to_jsonb(api_definitions.*)",
    )
    .bind(id)
    .bind(json!(artifacts))
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    audit(&db, user.user_id(), "platform.api.generated", &identifier).await;
    Ok(Json(ApiResponse::new(row)))
}

// ------------------------------------------------------------ Service registry

async fn list_services(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<Value>>>> {
    crate::api::require_platform(&user, &db).await?;
    let rows: Vec<Value> = sqlx::query_scalar(
        r#"SELECT to_jsonb(s) || jsonb_build_object(
                'api_count', (SELECT count(*) FROM shared.api_definitions a WHERE a.service = s.identifier))
           FROM shared.service_registry s ORDER BY s.identifier"#,
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn register_service(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<Value>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let identifier = str_field(&body, "identifier").unwrap_or_default();
    let name = str_field(&body, "name").unwrap_or_default();
    let port = body.get("port").and_then(Value::as_i64).unwrap_or(0);
    if !valid_code(&identifier) || name.is_empty() || !(1..=65535).contains(&port) {
        return Err(ApiError::Validation(
            "identifier, name and a valid port are required".into(),
        ));
    }
    let row = sqlx::query_scalar(
        r#"INSERT INTO shared.service_registry
           (identifier, name, purpose, port, base_url, version, dependencies)
           VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING to_jsonb(service_registry.*)"#,
    )
    .bind(identifier.clone())
    .bind(name)
    .bind(str_or(&body, "purpose", ""))
    .bind(port as i32)
    .bind(str_or(&body, "base_url", ""))
    .bind(str_or(&body, "version", "1.0.0"))
    .bind(body.get("dependencies").cloned().unwrap_or(json!([])))
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    audit(
        &db,
        user.user_id(),
        "platform.service.registered",
        &identifier,
    )
    .await;
    Ok(Json(ApiResponse::new(row)))
}

async fn update_service(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(identifier): Path<String>,
    Json(body): Json<Value>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let row = sqlx::query_scalar(
        r#"UPDATE shared.service_registry SET
             name = COALESCE($2,name), purpose = COALESCE($3,purpose),
             base_url = COALESCE($4,base_url), version = COALESCE($5,version),
             dependencies = COALESCE($6,dependencies), status = COALESCE($7,status),
             updated_at = now()
           WHERE identifier = $1 RETURNING to_jsonb(service_registry.*)"#,
    )
    .bind(identifier)
    .bind(str_field(&body, "name"))
    .bind(str_field(&body, "purpose"))
    .bind(str_field(&body, "base_url"))
    .bind(str_field(&body, "version"))
    .bind(body.get("dependencies").cloned())
    .bind(str_field(&body, "status"))
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(row)))
}

// ------------------------------------------------------------ Features / releases / entitlements

async fn list_features(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<Value>>>> {
    crate::api::require_platform(&user, &db).await?;
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(f) FROM shared.module_features f ORDER BY module_code, code",
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn create_feature(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<Value>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let code = str_field(&body, "code").unwrap_or_default();
    let module_code = str_field(&body, "module_code").unwrap_or_default();
    let name = str_field(&body, "name").unwrap_or_default();
    if !valid_code(&code) || module_code.is_empty() || name.is_empty() {
        return Err(ApiError::Validation(
            "code, module_code and name are required".into(),
        ));
    }
    let row = sqlx::query_scalar(
        r#"INSERT INTO shared.module_features (code, module_code, name, description, dependencies, version)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING to_jsonb(module_features.*)"#,
    )
    .bind(code.clone())
    .bind(module_code)
    .bind(name)
    .bind(str_or(&body, "description", ""))
    .bind(body.get("dependencies").cloned().unwrap_or(json!([])))
    .bind(str_or(&body, "version", "1.0.0"))
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    audit(&db, user.user_id(), "platform.feature.created", &code).await;
    Ok(Json(ApiResponse::new(row)))
}

async fn update_feature(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(code): Path<String>,
    Json(body): Json<Value>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let row = sqlx::query_scalar(
        r#"UPDATE shared.module_features SET
             name = COALESCE($2,name), description = COALESCE($3,description),
             status = COALESCE($4,status), version = COALESCE($5,version),
             dependencies = COALESCE($6,dependencies)
           WHERE code = $1 RETURNING to_jsonb(module_features.*)"#,
    )
    .bind(code)
    .bind(str_field(&body, "name"))
    .bind(str_field(&body, "description"))
    .bind(str_field(&body, "status"))
    .bind(str_field(&body, "version"))
    .bind(body.get("dependencies").cloned())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(row)))
}

/// All feature overrides for one tenant (for the tenant detail toggles).
async fn list_tenant_features(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(tenant_id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<Value>>>> {
    crate::api::require_platform(&user, &db).await?;
    let rows: Vec<Value> = sqlx::query_scalar::<_, Value>(
        "SELECT to_jsonb(tf) FROM shared.tenant_features tf WHERE tf.tenant_id = $1 ORDER BY tf.feature_code",
    )
    .bind(tenant_id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

/// Per-tenant feature toggle — the write path the evaluator already reads.
async fn set_tenant_feature(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path((tenant_id, feature_code)): Path<(Uuid, String)>,
    Json(body): Json<Value>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let enabled = body
        .get("enabled")
        .and_then(Value::as_bool)
        .ok_or_else(|| ApiError::Validation("enabled (boolean) is required".into()))?;
    let row = sqlx::query_scalar(
        r#"INSERT INTO shared.tenant_features (tenant_id, feature_code, enabled)
           VALUES ($1,$2,$3)
           ON CONFLICT (tenant_id, feature_code) DO UPDATE SET enabled = EXCLUDED.enabled
           RETURNING to_jsonb(tenant_features.*)"#,
    )
    .bind(tenant_id)
    .bind(&feature_code)
    .bind(enabled)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    audit(
        &db,
        user.user_id(),
        "platform.feature.tenant_set",
        &tenant_id.to_string(),
    )
    .await;
    Ok(Json(ApiResponse::new(row)))
}

async fn list_releases(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<Value>>>> {
    crate::api::require_platform(&user, &db).await?;
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(r) FROM shared.module_releases r ORDER BY created_at DESC LIMIT 100",
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

/// Effective entitlement: plan inclusion + explicit tenant override.
async fn check_entitlement(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path((tenant_id, module_code)): Path<(Uuid, String)>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let plan: Option<String> = sqlx::query_scalar(
        "SELECT plan FROM shared.tenant_subscription_plans WHERE tenant_id = $1 AND status = 'active'",
    )
    .bind(tenant_id)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let (in_plan, overridden): (bool, bool) = sqlx::query_as(
        r#"SELECT
             EXISTS (SELECT 1 FROM shared.plan_modules p WHERE p.plan = $2 AND p.module_code = $3 AND p.enabled),
             EXISTS (SELECT 1 FROM shared.tenant_module_assignments a WHERE a.tenant_id = $1 AND a.module_code = $3)"#,
    )
    .bind(tenant_id)
    .bind(plan.clone().unwrap_or_default())
    .bind(&module_code)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    // Same centralized engine the middleware enforces (global state,
    // dependencies and subscription included); failures fail closed.
    let allowed = hrms_database::evaluate_module_entitlement(&db, tenant_id, &module_code).await?;
    Ok(Json(ApiResponse::new(json!({
        "tenant_id": tenant_id,
        "module_code": module_code,
        "plan": plan,
        "in_plan": in_plan,
        "explicit_override": overridden,
        "enabled": allowed,
    }))))
}

/// Real counts for platform charts.
async fn metrics(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let by_category: Vec<(String, i64)> = sqlx::query_as(
        "SELECT category, count(*) FROM shared.product_modules GROUP BY category ORDER BY category",
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let by_service: Vec<(String, i64)> = sqlx::query_as(
        "SELECT service, count(*) FROM shared.api_definitions GROUP BY service ORDER BY service",
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let by_status: Vec<(String, i64)> =
        sqlx::query_as("SELECT status, count(*) FROM shared.service_registry GROUP BY status")
            .fetch_all(&db)
            .await
            .map_err(map_db_error)?;
    let api_health: Vec<(i32, i64, i32)> = sqlx::query_as(
        "SELECT status_code / 100, count(*), COALESCE(avg(duration_ms)::int,0) FROM shared.api_metrics GROUP BY 1 ORDER BY 1",
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let by_plan: Vec<(String, i64)> = sqlx::query_as(
        "SELECT COALESCE(plan,'none'), count(*) FROM shared.tenant_subscription_plans GROUP BY 1 ORDER BY 1",
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let tenants: i64 =
        sqlx::query_scalar("SELECT count(*) FROM org.tenants WHERE status = 'active'")
            .fetch_one(&db)
            .await
            .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(json!({
        "modules_by_category": by_category,
        "apis_by_service": by_service,
        "services_by_status": by_status,
        "api_health": api_health,
        "tenants_by_plan": by_plan,
        "active_tenants": tenants,
    }))))
}

/// Tenant-versus-module matrix for the platform organization detail page.
/// Effective status comes from the same engine the middleware enforces.
async fn organization_module_matrix(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let plan: Option<String> = sqlx::query_scalar(
        "SELECT plan FROM shared.tenant_subscription_plans \
         WHERE tenant_id = $1 AND status = 'active'",
    )
    .bind(id)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let modules: Vec<(String, String, String, bool, String, Value)> = sqlx::query_as(
        r#"SELECT code, name, lifecycle, enabled, backend_service, dependencies
           FROM shared.product_modules ORDER BY code"#,
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let mut rows = Vec::new();
    for (code, name, lifecycle, global_enabled, backend_service, dependencies) in modules {
        let assignment: Option<bool> = sqlx::query_scalar(
            "SELECT enabled FROM shared.tenant_module_assignments \
             WHERE tenant_id = $1 AND module_code = $2",
        )
        .bind(id)
        .bind(&code)
        .fetch_optional(&db)
        .await
        .map_err(map_db_error)?;
        let in_plan: bool = match &plan {
            Some(plan) => sqlx::query_scalar(
                "SELECT EXISTS (SELECT 1 FROM shared.plan_modules \
                     WHERE plan = $1 AND module_code = $2 AND enabled)",
            )
            .bind(plan)
            .bind(&code)
            .fetch_one(&db)
            .await
            .map_err(map_db_error)?,
            None => false,
        };
        let effective = hrms_database::evaluate_module_entitlement(&db, id, &code).await?;
        rows.push(json!({
            "code": code,
            "name": name,
            "lifecycle": lifecycle,
            "global_enabled": global_enabled,
            "backend_service": backend_service,
            "dependencies": dependencies,
            "in_plan": in_plan,
            "assignment": assignment,
            "effective": effective,
        }));
    }
    Ok(Json(ApiResponse::new(json!({
        "tenant_id": id,
        "plan": plan,
        "modules": rows,
    }))))
}

async fn list_module_requests(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<Value>>>> {
    crate::api::require_platform(&user, &db).await?;
    let rows: Vec<Value> = sqlx::query_scalar(
        r#"SELECT jsonb_build_object(
                  'id', r.id,
                  'tenant_id', r.tenant_id,
                  'tenant_slug', t.slug,
                  'module_code', r.module_code,
                  'kind', r.kind,
                  'message', r.message,
                  'status', r.status,
                  'created_at', r.created_at
              )
           FROM shared.module_requests r
           JOIN org.tenants t ON t.id = r.tenant_id
           ORDER BY r.created_at DESC LIMIT 200"#,
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

/// Approving an `enable` request also writes the tenant assignment (the
/// platform override); rejecting never touches entitlements. Both outcomes
/// are audit-logged.
async fn decide_module_request(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<Value>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    crate::api::require_platform(&user, &db).await?;
    let status = body["status"].as_str().unwrap_or("");
    if !matches!(status, "approved" | "rejected") {
        return Err(ApiError::Validation(
            "status must be approved or rejected".into(),
        ));
    }

    // Lock the request and apply its entitlement change + decision atomically.
    // Two platform operators cannot decide the same pending request concurrently.
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let row: Option<(Uuid, String, String, String)> = sqlx::query_as(
        "SELECT tenant_id, module_code, kind, status FROM shared.module_requests WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let Some((tenant_id, module_code, kind, current)) = row else {
        return Err(ApiError::NotFound);
    };
    if current != "pending" {
        return Err(ApiError::Conflict(format!(
            "module request is already {current}"
        )));
    }
    if status == "approved" && kind == "enable" {
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM shared.product_modules WHERE code = $1)",
        )
        .bind(&module_code)
        .fetch_one(&mut *tx)
        .await
        .map_err(map_db_error)?;
        if !exists {
            return Err(ApiError::Conflict("module no longer exists".into()));
        }
        sqlx::query(
            r#"INSERT INTO shared.tenant_module_assignments (tenant_id, module_code, enabled, source)
               VALUES ($1,$2,true,'explicit')
               ON CONFLICT (tenant_id, module_code)
               DO UPDATE SET enabled = true, updated_at = now()"#,
        )
        .bind(tenant_id)
        .bind(&module_code)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    }
    sqlx::query(
        "UPDATE shared.module_requests SET status = $2, decided_by_user_id = $3, decided_at = now() \
         WHERE id = $1 AND status = 'pending'",
    )
    .bind(id)
    .bind(status)
    .bind(user.user_id())
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;

    audit(
        &db,
        user.user_id(),
        "platform.module_request.decided",
        &module_code,
    )
    .await;
    let row: Value =
        sqlx::query_scalar("SELECT to_jsonb(r) FROM shared.module_requests r WHERE id = $1")
            .bind(id)
            .fetch_one(&db)
            .await
            .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entity() -> Value {
        json!({ "code": "tasks", "target_schema": "app" })
    }

    #[test]
    fn rejects_unsafe_identifiers_and_types() {
        assert!(safe_identifier("task_items"));
        assert!(!safe_identifier("tasks; DROP TABLE users"));
        assert!(!safe_identifier("1tasks"));
        assert!(safe_type("uuid"));
        assert!(!safe_type("text); DROP TABLE users; --"));
    }

    #[test]
    fn emits_ddl_with_primary_key_and_index() {
        let columns = vec![
            json!({ "name": "id", "data_type": "uuid", "nullable": false, "primary_key": true, "position": 0 }),
            json!({ "name": "name", "data_type": "text", "nullable": false, "is_unique": true, "indexed": true, "position": 1 }),
        ];
        let sql = compile_entity_sql(&entity(), &columns).unwrap();
        assert!(sql.contains("CREATE SCHEMA IF NOT EXISTS app"));
        assert!(sql.contains("CREATE TABLE IF NOT EXISTS app.tasks"));
        assert!(sql.contains("PRIMARY KEY (id)"));
        assert!(sql.contains("UNIQUE (name)"));
        assert!(sql.contains("CREATE INDEX IF NOT EXISTS idx_tasks_name"));
    }

    #[test]
    fn refuses_empty_entity() {
        assert!(compile_entity_sql(&entity(), &[]).is_err());
    }

    #[test]
    fn registry_openapi_marks_deprecated_and_keeps_permissions() {
        let doc = build_registry_openapi(vec![
            json!({
                "identifier": "leave.apply", "name": "Apply for leave", "method": "POST",
                "path": "/api/v1/leave/applications", "service": "leave",
                "permission": "leave.apply", "status": "active", "auth_required": true,
                "tenant_scope": "tenant", "version": "1.0.0",
                "request_schema": { "type": "object" }, "response_schema": { "type": "object" }
            }),
            json!({
                "identifier": "auth.legacy", "name": "Legacy login", "method": "GET",
                "path": "/api/v1/auth/legacy", "service": "auth",
                "status": "deprecated", "auth_required": false
            }),
        ]);
        let apply = &doc["paths"]["/api/v1/leave/applications"]["post"];
        assert_eq!(apply["x-permission"], "leave.apply");
        assert_eq!(apply["x-tenant-scope"], "tenant");
        assert_eq!(apply["deprecated"], false);
        assert!(apply["requestBody"].is_object());
        let legacy = &doc["paths"]["/api/v1/auth/legacy"]["get"];
        assert_eq!(legacy["deprecated"], true);
        assert!(legacy["security"].as_array().unwrap().is_empty());
        assert!(legacy.get("requestBody").is_none());
    }
}

#[cfg(test)]
mod api_generation_tests {
    use super::{api_handler_parts, api_table_for_path};

    #[test]
    fn table_derivation_uses_last_static_segment() {
        assert_eq!(
            api_table_for_path("/api/v1/leave/applications").as_deref(),
            Some("applications")
        );
        assert_eq!(
            api_table_for_path("/api/v1/employees/{id}").as_deref(),
            Some("employees")
        );
        assert_eq!(api_table_for_path("/"), None);
        assert_eq!(api_table_for_path("/api/v1/{id}"), None);
    }

    #[test]
    fn handlers_are_tenant_scoped() {
        let (_, get) = api_handler_parts("GET", "applications", false, "").unwrap();
        assert!(get.contains("WHERE tenant_id = $1"));
        let (route, delete) =
            api_handler_parts("DELETE", "applications", true, "leave.apply").unwrap();
        assert_eq!(route, "delete");
        assert!(delete.contains("require(&user, \"leave.apply\")?;"));
        assert!(delete.contains("DELETE FROM applications"));
        assert!(api_handler_parts("DELETE", "applications", false, "").is_err());
    }
}
