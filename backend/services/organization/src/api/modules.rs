use std::collections::{HashMap, HashSet};

use axum::Json;
use axum::extract::Extension;
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{
    TenantPools, evaluate_feature_entitlement, evaluate_module_entitlement, map_db_error,
};
use hrms_security::{AuthUser, require};
use serde::Deserialize;
use serde_json::Value;
use uuid::Uuid;

#[derive(sqlx::FromRow)]
struct ModuleListRow {
    code: String,
    name: String,
    description: String,
    category: String,
    version: String,
    enabled: bool,
    lifecycle: String,
    dependencies: serde_json::Value,
    frontend_route: Option<String>,
}

/// Tenant-facing module catalogue: every registered module with its global
/// state, plan inclusion, tenant assignment and effective entitlement for
/// the caller's organization. Effective access is computed by the same
/// engine the middleware enforces — the UI never decides on its own.
pub(super) async fn list_tenant_modules(
    user: AuthUser,
    Extension(pools): Extension<TenantPools>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    require(&user, "organization.manage")?;
    let master = pools.master().clone();
    let tenant_id = user.tenant_id();

    let plan: Option<String> = sqlx::query_scalar(
        "SELECT plan FROM shared.tenant_subscription_plans \
         WHERE tenant_id = $1 AND status = 'active'",
    )
    .bind(tenant_id)
    .fetch_optional(&master)
    .await
    .map_err(map_db_error)?;

    let modules: Vec<ModuleListRow> = sqlx::query_as(
        r#"SELECT code, name, description, category, version, enabled, lifecycle,
                      dependencies, frontend_route
               FROM shared.product_modules ORDER BY category, code"#,
    )
    .fetch_all(&master)
    .await
    .map_err(map_db_error)?;

    // Loaded once instead of two queries per module.
    let assignments: HashMap<String, bool> = sqlx::query_as::<_, (String, bool)>(
        "SELECT module_code, enabled FROM shared.tenant_module_assignments WHERE tenant_id = $1",
    )
    .bind(tenant_id)
    .fetch_all(&master)
    .await
    .map_err(map_db_error)?
    .into_iter()
    .collect();
    let plan_modules: HashSet<String> = match &plan {
        Some(plan) => sqlx::query_scalar::<_, String>(
            "SELECT module_code FROM shared.plan_modules WHERE plan = $1 AND enabled",
        )
        .bind(plan)
        .fetch_all(&master)
        .await
        .map_err(map_db_error)?
        .into_iter()
        .collect(),
        None => HashSet::new(),
    };

    let mut out = Vec::new();
    for row in modules {
        let code = row.code;
        let name = row.name;
        let description = row.description;
        let category = row.category;
        let version = row.version;
        let global_enabled = row.enabled;
        let lifecycle = row.lifecycle;
        let dependencies = row.dependencies;
        let route = row.frontend_route;
        let assignment = assignments.get(&code).copied();
        let in_plan = plan_modules.contains(&code);
        let effective = evaluate_module_entitlement(&master, tenant_id, &code).await?;
        out.push(serde_json::json!({
            "code": code,
            "name": name,
            "description": description,
            "category": category,
            "version": version,
            "lifecycle": lifecycle,
            "global_enabled": global_enabled,
            "frontend_route": route,
            "dependencies": dependencies,
            "in_plan": in_plan,
            "assignment": assignment,
            "effective": effective,
        }));
    }

    let features: Vec<(String, String, String, String)> = sqlx::query_as(
        "SELECT code, module_code, name, status FROM shared.module_features ORDER BY module_code, code",
    )
    .fetch_all(&master)
    .await
    .map_err(map_db_error)?;
    let feature_overrides: HashMap<String, bool> = sqlx::query_as::<_, (String, bool)>(
        "SELECT feature_code, enabled FROM shared.tenant_features WHERE tenant_id = $1",
    )
    .bind(tenant_id)
    .fetch_all(&master)
    .await
    .map_err(map_db_error)?
    .into_iter()
    .collect();
    let mut feature_out = Vec::new();
    for (code, module_code, name, status) in features {
        let effective = evaluate_feature_entitlement(&master, tenant_id, &code).await?;
        let override_enabled = feature_overrides.get(&code).copied();
        feature_out.push(serde_json::json!({
            "code": code,
            "module_code": module_code,
            "name": name,
            "status": status,
            "effective": effective,
            "tenant_override": override_enabled,
        }));
    }

    Ok(Json(ApiResponse::new(serde_json::json!({
        "plan": plan,
        "tenant_id": tenant_id,
        "modules": out,
        "features": feature_out,
    }))))
}

#[derive(Debug, Deserialize)]
pub(super) struct ModuleRequestCreate {
    pub module_code: String,
    pub kind: Option<String>,
    pub message: Option<String>,
}

/// Tenant administrators request a module enablement or a plan upgrade.
/// Requests land in the platform database for MyHRMSAdmin to decide; a
/// request never changes entitlements by itself.
pub(super) async fn create_module_request(
    user: AuthUser,
    Extension(pools): Extension<TenantPools>,
    Json(body): Json<ModuleRequestCreate>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    require(&user, "organization.manage")?;
    let master = pools.master().clone();
    let kind = body.kind.unwrap_or_else(|| "enable".into());
    if !matches!(kind.as_str(), "enable" | "upgrade") {
        return Err(ApiError::Validation(
            "kind must be enable or upgrade".into(),
        ));
    }
    let module_code = non_empty(&body.module_code, "module_code")?.to_string();
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM shared.product_modules WHERE code = $1)")
            .bind(&module_code)
            .fetch_one(&master)
            .await
            .map_err(map_db_error)?;
    if !exists {
        return Err(ApiError::Validation("unknown module_code".into()));
    }
    let row_id: Uuid = sqlx::query_scalar(
        r#"INSERT INTO shared.module_requests
           (tenant_id, module_code, kind, message, requested_by_user_id)
           VALUES ($1,$2,$3,$4,$5) RETURNING id"#,
    )
    .bind(user.tenant_id())
    .bind(&module_code)
    .bind(&kind)
    .bind(body.message.unwrap_or_default())
    .bind(user.user_id())
    .fetch_one(&master)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "id": row_id,
        "module_code": module_code,
        "kind": kind,
        "status": "pending",
    }))))
}
