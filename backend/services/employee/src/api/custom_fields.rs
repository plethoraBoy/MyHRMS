use axum::Json;
use axum::extract::{Extension, Path};
use axum::http::StatusCode;
use chrono::{DateTime, NaiveDate, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Serialize, FromRow)]
pub(super) struct CustomFieldRow {
    pub id: Uuid,
    pub field_key: String,
    pub label: String,
    pub field_type: String,
    pub options: serde_json::Value,
    pub sort_order: i32,
    pub is_active: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct CustomFieldCreate {
    pub field_key: String,
    pub label: String,
    pub field_type: Option<String>,
    pub options: Option<serde_json::Value>,
    pub sort_order: Option<i32>,
}

#[derive(Debug, Deserialize)]
pub(super) struct CustomValuesPut {
    pub values: std::collections::HashMap<String, String>,
}

fn valid_field_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 64
        && key.chars().next().is_some_and(|c| c.is_ascii_lowercase())
        && key
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
}

pub(super) async fn create_definition(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CustomFieldCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<CustomFieldRow>>)> {
    require(&user, "employee.create")?;
    let key = non_empty(&body.field_key, "field_key")?.to_string();
    if !valid_field_key(&key) {
        return Err(ApiError::Validation(
            "field_key must be lowercase words joined by underscores".into(),
        ));
    }
    let field_type = body.field_type.unwrap_or_else(|| "text".into());
    if !matches!(field_type.as_str(), "text" | "number" | "date" | "select") {
        return Err(ApiError::Validation(
            "field_type must be text, number, date or select".into(),
        ));
    }
    let options = body.options.unwrap_or_else(|| serde_json::json!([]));
    if field_type == "select" && !options.as_array().is_some_and(|items| !items.is_empty()) {
        return Err(ApiError::Validation(
            "select fields need a non-empty options array".into(),
        ));
    }
    let row = sqlx::query_as::<_, CustomFieldRow>(
        r#"INSERT INTO emp.custom_field_definitions
           (tenant_id, field_key, label, field_type, options, sort_order)
           VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (tenant_id, field_key)
           DO UPDATE SET label = EXCLUDED.label, field_type = EXCLUDED.field_type,
                         options = EXCLUDED.options, sort_order = EXCLUDED.sort_order,
                         is_active = true
           RETURNING id, field_key, label, field_type, options, sort_order, is_active, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(&key)
    .bind(non_empty(&body.label, "label")?)
    .bind(&field_type)
    .bind(options)
    .bind(body.sort_order.unwrap_or(0))
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_definitions(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<CustomFieldRow>>>> {
    require(&user, "employee.view")?;
    let rows = sqlx::query_as::<_, CustomFieldRow>(
        r#"SELECT id, field_key, label, field_type, options, sort_order, is_active, created_at
           FROM emp.custom_field_definitions
           WHERE tenant_id = $1 AND is_active ORDER BY sort_order, field_key"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn employee_in_tenant(db: &Db, tenant_id: Uuid, employee_id: Uuid) -> ApiResult<()> {
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM emp.employees WHERE id = $1 AND tenant_id = $2)",
    )
    .bind(employee_id)
    .bind(tenant_id)
    .fetch_one(db)
    .await
    .map_err(map_db_error)?;
    if !exists {
        return Err(ApiError::NotFound);
    }
    Ok(())
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct CustomValueRow {
    pub field_key: String,
    pub label: String,
    pub field_type: String,
    pub value: String,
}

pub(super) async fn get_values(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<CustomValueRow>>>> {
    require(&user, "employee.view")?;
    // Same row scope as the employee detail reads: plain employees only
    // their own custom values, managers their reports', elevated the tenant.
    super::employees::fetch_scoped(&db, &user, id).await?;
    let rows = sqlx::query_as::<_, CustomValueRow>(
        r#"SELECT d.field_key, d.label, d.field_type, COALESCE(v.value_text, '') AS value
           FROM emp.custom_field_definitions d
           LEFT JOIN emp.employee_custom_values v
             ON v.definition_id = d.id AND v.employee_id = $2
           WHERE d.tenant_id = $1 AND d.is_active
           ORDER BY d.sort_order, d.field_key"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

fn validate_value(field_type: &str, value: &str, options: &serde_json::Value) -> ApiResult<()> {
    match field_type {
        "number" => {
            if value.parse::<f64>().is_err() {
                return Err(ApiError::Validation("value must be a number".into()));
            }
        }
        "date" => {
            if NaiveDate::parse_from_str(value, "%Y-%m-%d").is_err() {
                return Err(ApiError::Validation("value must be YYYY-MM-DD".into()));
            }
        }
        "select" => {
            let allowed: Vec<&str> = options
                .as_array()
                .map(|items| items.iter().filter_map(|v| v.as_str()).collect())
                .unwrap_or_default();
            if !allowed.contains(&value) {
                return Err(ApiError::Validation(
                    "value is not one of the defined options".into(),
                ));
            }
        }
        _ => {
            if value.len() > 2000 {
                return Err(ApiError::Validation("value exceeds 2000 characters".into()));
            }
        }
    }
    Ok(())
}

pub(super) async fn put_values(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<CustomValuesPut>,
) -> ApiResult<Json<ApiResponse<Vec<CustomValueRow>>>> {
    require(&user, "employee.update")?;
    // Enforce the same object scope as reads: only self / direct report (manager) / tenant (elevated).
    super::employees::fetch_scoped(&db, &user, id).await?;
    let mut tx = db.begin().await.map_err(map_db_error)?;
    for (key, value) in &body.values {
        let def: Option<(Uuid, String, serde_json::Value)> = sqlx::query_as(
            r#"SELECT id, field_type, options FROM emp.custom_field_definitions
               WHERE tenant_id = $1 AND field_key = $2 AND is_active"#,
        )
        .bind(user.tenant_id())
        .bind(key)
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_db_error)?;
        let Some((definition_id, field_type, options)) = def else {
            return Err(ApiError::Validation(format!("unknown custom field: {key}")));
        };
        if !value.is_empty() {
            validate_value(&field_type, value, &options)?;
        }
        sqlx::query(
            r#"INSERT INTO emp.employee_custom_values (tenant_id, employee_id, definition_id, value_text)
               VALUES ($1,$2,$3,$4)
               ON CONFLICT (employee_id, definition_id)
               DO UPDATE SET value_text = EXCLUDED.value_text, updated_at = now()"#,
        )
        .bind(user.tenant_id())
        .bind(id)
        .bind(definition_id)
        .bind(value)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    }
    tx.commit().await.map_err(map_db_error)?;
    get_values(user, Extension(db), Path(id)).await
}
