use axum::extract::{Extension, Path};
use axum::routing::{get, post};
use axum::{Json, Router};
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::{Db, map_db_error};
use hrms_security::AuthUser;
use serde::Deserialize;
use uuid::Uuid;

#[derive(Deserialize)]
pub struct EnableModuleRequest {
    #[serde(default)]
    pub enabled: bool,
}

#[derive(Clone, Debug, serde::Serialize, sqlx::FromRow)]
pub struct TenantModuleAdminRow {
    pub module_code: String,
    pub name: String,
    pub description: String,
    pub version: String,
    pub lifecycle: String,
    pub backend_service: Option<String>,
    pub frontend_route: Option<String>,
    pub catalogue_enabled: bool,
    pub tenant_enabled: bool,
    pub source: Option<String>,
    pub limits: serde_json::Value,
    pub updated_at: Option<chrono::DateTime<chrono::Utc>>,
}

/// List modules assigned to a tenant, with their enablement status.
/// Platform administrators only. Complements the existing
/// GET /api/v1/platform/modules (catalogue) and
/// /api/v1/platform/module-assignments (explicit PUT) endpoints.
pub async fn list_tenant_modules_for_admin(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(tenant_id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<TenantModuleAdminRow>>>> {
    require_platform(&user, &db).await?;

    let tenant_exists: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM org.tenants WHERE id = $1)")
            .bind(tenant_id)
            .fetch_one(&db)
            .await
            .map_err(map_db_error)?;

    if !tenant_exists {
        return Err(ApiError::NotFound);
    }

    let rows: Vec<TenantModuleAdminRow> = sqlx::query_as(
        r#"SELECT pm.code as module_code, pm.name, pm.description, pm.version,
                  pm.lifecycle, pm.backend_service, pm.frontend_route,
                  pm.enabled as catalogue_enabled,
                  COALESCE(tma.enabled, false) as tenant_enabled,
                  tma.source,
                  COALESCE(tma.limits, '{}'::jsonb) as limits,
                  tma.updated_at
           FROM shared.product_modules pm
           LEFT JOIN shared.tenant_module_assignments tma
             ON tma.module_code = pm.code AND tma.tenant_id = $1
           ORDER BY pm.code"#,
    )
    .bind(tenant_id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(rows)))
}

/// Enable or disable a module for one tenant, applying the marketplace
/// contract (published module, backend service declared, dependencies
/// entitled, tenant active). Disabling never drops tenant data or tables.
async fn set_module_for_tenant(
    db: &Db,
    actor_id: Uuid,
    tenant_id: Uuid,
    module_code: &str,
    enabled: bool,
) -> ApiResult<()> {
    let tenant_status: Option<String> =
        sqlx::query_scalar("SELECT status FROM org.tenants WHERE id = $1")
            .bind(tenant_id)
            .fetch_optional(db)
            .await
            .map_err(map_db_error)?;
    let tenant_status = tenant_status.ok_or(ApiError::NotFound)?;

    let module: Option<(String, Option<String>, serde_json::Value)> = sqlx::query_as(
        "SELECT lifecycle, backend_service, dependencies FROM shared.product_modules WHERE code = $1",
    )
    .bind(module_code)
    .fetch_optional(db)
    .await
    .map_err(map_db_error)?;
    let (lifecycle, backend_service, dependencies) = module.ok_or(ApiError::NotFound)?;

    if enabled {
        if tenant_status != "active" {
            return Err(ApiError::Conflict(
                "tenant must be active to enable a module".into(),
            ));
        }
        if !matches!(lifecycle.as_str(), "published" | "active" | "deployed") {
            return Err(ApiError::Conflict(format!(
                "module {module_code} is not published (lifecycle: {lifecycle})"
            )));
        }
        if backend_service.as_deref().unwrap_or("").trim().is_empty() {
            return Err(ApiError::Conflict(format!(
                "module {module_code} declares no backend service"
            )));
        }
        if let Some(deps) = dependencies.as_array() {
            for dep in deps {
                let Some(dep_code) = dep.as_str() else {
                    continue;
                };
                if !hrms_database::evaluate_module_entitlement(db, tenant_id, dep_code).await? {
                    return Err(ApiError::Conflict(format!(
                        "dependency {dep_code} of module {module_code} is not enabled for this tenant"
                    )));
                }
            }
        }
    }

    sqlx::query(
        r#"INSERT INTO shared.tenant_module_assignments (tenant_id, module_code, enabled, limits, source, updated_at)
           VALUES ($1, $2, $3, '{}'::jsonb, 'explicit', now())
           ON CONFLICT (tenant_id, module_code)
           DO UPDATE SET enabled = $3, source = 'explicit', updated_at = now()"#,
    )
    .bind(tenant_id)
    .bind(module_code)
    .bind(enabled)
    .execute(db)
    .await
    .map_err(map_db_error)?;

    // A dependency enabled by the previous request must be visible to the
    // next one immediately (the entitlement cache would otherwise answer
    // from stale state for up to its TTL).
    hrms_database::invalidate_module_entitlements(tenant_id).await;

    let action = if enabled {
        "platform.tenant_module.enabled"
    } else {
        "platform.tenant_module.disabled"
    };
    if let Err(e) = sqlx::query(
        "INSERT INTO shared.platform_audit_logs (actor_id, action, target_type, target_id, metadata)
         VALUES ($1, $2, 'organisation', $3, $4)",
    )
    .bind(actor_id)
    .bind(action)
    .bind(tenant_id)
    .bind(serde_json::json!({
        "tenant_id": tenant_id,
        "module_code": module_code,
        "enabled": enabled,
    }))
    .execute(db)
    .await
    {
        tracing::error!(%e, "module audit write failed");
    }
    Ok(())
}

/// Enable or disable a module for a tenant. Platform admins only.
pub async fn set_tenant_module_enabled(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path((tenant_id, module_code)): Path<(Uuid, String)>,
    Json(body): Json<EnableModuleRequest>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require_platform(&user, &db).await?;
    set_module_for_tenant(&db, user.user_id(), tenant_id, &module_code, body.enabled).await?;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "tenant_id": tenant_id,
        "module_code": module_code,
        "enabled": body.enabled,
    }))))
}

#[derive(Deserialize)]
pub struct BulkEnableModuleRequest {
    pub tenant_ids: Vec<Uuid>,
    #[serde(default)]
    pub enabled: bool,
}

/// Bulk enable/disable one module for an explicitly selected tenant list.
/// Each tenant is applied (and reported) independently: one failure never
/// marks the others failed. Platform admins only.
pub async fn bulk_set_tenant_module_enabled(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(module_code): Path<String>,
    Json(body): Json<BulkEnableModuleRequest>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require_platform(&user, &db).await?;
    if body.tenant_ids.is_empty() {
        return Err(ApiError::Validation("tenant_ids must not be empty".into()));
    }
    if body.tenant_ids.len() > 100 {
        return Err(ApiError::Validation(
            "tenant_ids exceeds the 100-tenant bulk limit".into(),
        ));
    }
    let mut seen = std::collections::HashSet::new();
    let mut results = Vec::new();
    for tenant_id in &body.tenant_ids {
        if !seen.insert(*tenant_id) {
            continue;
        }
        let (ok, error) = match set_module_for_tenant(
            &db,
            user.user_id(),
            *tenant_id,
            &module_code,
            body.enabled,
        )
        .await
        {
            Ok(()) => (true, None),
            Err(e) => (false, Some(e.to_string())),
        };
        results.push(serde_json::json!({
            "tenant_id": tenant_id,
            "module_code": module_code,
            "enabled": body.enabled,
            "ok": ok,
            "error": error,
        }));
    }
    let succeeded = results.iter().filter(|r| r["ok"] == true).count();
    Ok(Json(ApiResponse::new(serde_json::json!({
        "module_code": module_code,
        "enabled": body.enabled,
        "requested": seen.len(),
        "succeeded": succeeded,
        "failed": seen.len() - succeeded,
        "results": results,
    }))))
}

/// Require super_admin role on the platform tenant.
async fn require_platform(user: &AuthUser, db: &Db) -> ApiResult<()> {
    if !user.has_role("super_admin") {
        return Err(ApiError::Forbidden);
    }
    let platform_slug = std::env::var("PLATFORM_TENANT_SLUG").unwrap_or_else(|_| "platform".into());
    let is_platform: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM org.tenants WHERE id = $1 AND slug = $2)")
            .bind(user.tenant_id())
            .bind(&platform_slug)
            .fetch_one(db)
            .await
            .map_err(map_db_error)?;
    if is_platform {
        Ok(())
    } else {
        Err(ApiError::Forbidden)
    }
}

pub fn routes() -> Router {
    // NOTE: GET /api/v1/platform/modules already exists in billing.rs
    // (list_product_modules); these are the per-tenant views on top of it.
    Router::new()
        .route(
            "/api/v1/platform/tenants/{tenant_id}/modules",
            get(list_tenant_modules_for_admin),
        )
        .route(
            "/api/v1/platform/tenants/{tenant_id}/modules/{module_code}",
            post(set_tenant_module_enabled),
        )
        .route(
            "/api/v1/platform/modules/{module_code}/bulk",
            post(bulk_set_tenant_module_enabled),
        )
}
