use axum::extract::{Extension, Path};
use axum::http::StatusCode;
use axum::routing::{delete, get, patch, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{
    Db, health, map_db_error, migrate_tenant_database, pool_for_tenant, provision_tenant_database,
    schema_version,
};
use hrms_security::{AuthUser, InternalAuth, InternalToken, JwtConfig, hash_password};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

mod platform_infrastructure;
mod platform_organizations;
use platform_infrastructure::*;
use platform_organizations::*;

mod ai;
mod assets;
mod billing;
mod builders;
mod documents;
mod locations;
mod modules;
mod search;
mod settings;
mod support;
mod tenant;
mod tenant_settings;
mod workforce;
use billing::*;
use settings::*;
use support::*;
use tenant::*;

/// Platform administration belongs to the SaaS operator: a super_admin of the
/// platform tenant. A tenant's own super_admin (e.g. a bootstrapped customer
/// admin) must never reach platform endpoints.
pub(crate) async fn require_platform(user: &AuthUser, db: &Db) -> ApiResult<()> {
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

/// Platform work needs the platform identity plus the area permission. The
/// super_admin role (or "*" permission) is the break-glass path and keeps
/// working; everyone else needs the specific platform.* code.
pub(crate) async fn require_platform_perm(
    user: &AuthUser,
    db: &Db,
    permission: &str,
) -> ApiResult<()> {
    require_platform(user, db).await?;
    if user.has_role("super_admin") || user.has(permission) {
        Ok(())
    } else {
        Err(ApiError::Forbidden)
    }
}

/// Which platform permission a path+method needs. Reads need the view code,
/// mutations the manage/create code. Unknown paths fall back to manage so new
/// routes fail closed for non-super-admins.
fn platform_permission_for(method: &axum::http::Method, path: &str) -> &'static str {
    let rest = path.strip_prefix("/api/v1/platform").unwrap_or(path);
    let seg = rest.trim_start_matches('/').split('/').next().unwrap_or("");
    let read = *method == axum::http::Method::GET || *method == axum::http::Method::HEAD;
    match seg {
        "organizations" | "tenants" => {
            if read {
                "platform.tenants.view"
            } else if rest.contains("/status") || rest.contains("/decommission") {
                "platform.tenants.suspend"
            } else if *method == axum::http::Method::POST
                && !rest.contains("/provision")
                && !rest.contains("/backups")
                && !rest.contains("/restore")
                && !rest.contains("/verify-database")
            {
                "platform.tenants.create"
            } else {
                "platform.tenants.manage"
            }
        }
        "backups" | "usage" => "platform.infrastructure.view",
        "database-servers" | "provisioning" | "migrations" => {
            if read {
                "platform.infrastructure.view"
            } else {
                "platform.infrastructure.manage"
            }
        }
        "invoices" | "subscriptions" => {
            if read {
                "platform.billing.view"
            } else {
                "platform.billing.manage"
            }
        }
        "modules" | "module-assignments" | "studio" => {
            if read {
                "platform.modules.view"
            } else {
                "platform.modules.manage"
            }
        }
        "audit-logs" => "platform.audit.view",
        "security" => "platform.security.view",
        "support" | "announcements" => "platform.support.manage",
        "settings" => "platform.settings.manage",
        "admins" | "tenant-admins" => "platform.admins.manage",
        _ => {
            if read {
                "platform.dashboard.view"
            } else {
                "platform.tenants.manage"
            }
        }
    }
}

/// Enforces platform.* permissions on /api/v1/platform/* before handlers run.
/// Paths outside /api/v1/platform pass through untouched (tenant HR APIs keep
/// their own require() checks).
async fn platform_perm_middleware(
    Extension(db): Extension<Db>,
    Extension(jwt): Extension<JwtConfig>,
    req: axum::extract::Request,
    next: axum::middleware::Next,
) -> Result<axum::response::Response, ApiError> {
    let path = req.uri().path().to_owned();
    if !path.starts_with("/api/v1/platform") || path == "/api/v1/platform/openapi.json" {
        // Health, metrics and internal service calls authenticate their own
        // way (or not at all); requiring a user JWT here would lock them out.
        return Ok(next.run(req).await);
    }
    // Platform paths need a user JWT: resolve claims without the AuthUser
    // extractor so unauthenticated calls get the same 401 the handlers gave.
    let claims = req
        .headers()
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .and_then(|token| hrms_security::verify(&jwt, token).ok())
        .ok_or(ApiError::Unauthorized)?;
    let user = AuthUser(claims);
    let permission = platform_permission_for(req.method(), &path);
    // Dashboard stats are view-only for every platform admin.
    let permission = if path.starts_with("/api/v1/platform/dashboard") {
        "platform.dashboard.view"
    } else {
        permission
    };
    require_platform_perm(&user, &db, permission).await?;
    Ok(next.run(req).await)
}

/// The platform tenant (the SaaS operator's own identity) always uses the
/// master database; mapping it to a tenant database would lock out platform
/// sign-in.
fn ensure_provisionable(slug: &str) -> ApiResult<()> {
    if slug == "platform" {
        return Err(ApiError::Validation(
            "the platform tenant always uses the master database".into(),
        ));
    }
    Ok(())
}

fn validate_slug(slug: &str) -> ApiResult<String> {
    let slug = slug.trim().to_lowercase();
    if slug.len() < 2
        || slug.len() > 40
        || !slug
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    {
        return Err(ApiError::Validation(
            "slug must be 2-40 lowercase letters, digits or hyphens".into(),
        ));
    }
    Ok(slug)
}

pub fn router(db: Db, jwt: JwtConfig, internal_token: String) -> Router {
    let pools = hrms_database::TenantPools::new(db.clone(), 5);
    Router::new()
        .route("/healthz", get(healthz))
        .route("/health/live", get(healthz))
        .route("/readyz", get(readyz))
        .route("/health/ready", get(readyz))
        .route("/metrics", get(metrics))
        .route(
            "/api/v1/organization/companies",
            post(create_company).get(list_companies),
        )
        .route(
            "/api/v1/organizations",
            post(create_company).get(list_companies),
        )
        .route(
            "/api/v1/organizations/{id}",
            get(get_company).patch(update_company),
        )
        .route(
            "/api/v1/organizations/{id}/departments",
            get(list_departments_for_company).post(create_department_for_company),
        )
        .route(
            "/api/v1/organization/departments",
            post(create_department).get(list_departments),
        )
        .route(
            "/api/v1/organization/openapi.json",
            get(organization_openapi),
        )
        .route(
            "/api/v1/organization/settings",
            get(tenant_settings::list_settings).put(tenant_settings::put_settings),
        )
        .route(
            "/api/v1/organization/announcements",
            get(list_tenant_announcements),
        )
        .route(
            "/api/v1/organization/locations",
            get(locations::list_locations).post(locations::create_location),
        )
        .route(
            "/api/v1/organization/locations/{id}",
            patch(locations::update_location).delete(locations::delete_location),
        )
        .route(
            "/api/v1/organization/designations",
            get(locations::list_designations).post(locations::create_designation),
        )
        .route(
            "/api/v1/organization/designations/{id}",
            delete(locations::delete_designation),
        )
        .route("/api/v1/organization/search", get(search::global_search))
        .route(
            "/api/v1/organization/modules",
            get(modules::list_tenant_modules),
        )
        .route(
            "/api/v1/organization/module-requests",
            post(modules::create_module_request),
        )
        .route(
            "/api/v1/assets",
            post(assets::create_asset).get(assets::list_assets),
        )
        .route("/api/v1/assets/{id}", get(assets::get_asset))
        .route("/api/v1/assets/{id}/assign", post(assets::assign_asset))
        .route("/api/v1/assets/{id}/return", post(assets::return_asset))
        .route("/api/v1/assets/{id}/status", post(assets::set_asset_status))
        .route(
            "/api/v1/assets/{id}/assignments",
            get(assets::list_asset_assignments),
        )
        .route(
            "/api/v1/workforce/positions",
            post(workforce::create_position).get(workforce::list_positions),
        )
        .route(
            "/api/v1/workforce/positions/{id}",
            patch(workforce::update_position),
        )
        .route(
            "/api/v1/workforce/contractors",
            post(workforce::create_contractor).get(workforce::list_contractors),
        )
        .route(
            "/api/v1/workforce/contractors/{id}/status",
            post(workforce::set_contractor_status),
        )
        .route(
            "/api/v1/documents",
            post(documents::create_document).get(documents::list_documents),
        )
        .route(
            "/api/v1/documents/signature-requests/mine",
            get(documents::my_signature_requests),
        )
        .route(
            "/api/v1/documents/{id}/versions",
            get(documents::list_versions).post(documents::add_version),
        )
        .route(
            "/api/v1/documents/{id}/versions/{version}/content",
            get(documents::download_version),
        )
        .route(
            "/api/v1/documents/templates",
            get(documents::list_templates).post(documents::create_template),
        )
        .route(
            "/api/v1/documents/templates/{id}/generate",
            post(documents::generate_from_template),
        )
        .route(
            "/api/v1/documents/{id}/signature-requests",
            get(documents::list_signature_requests).post(documents::create_signature_request),
        )
        .route(
            "/api/v1/documents/signature-requests/{id}/respond",
            post(documents::respond_signature),
        )
        .route(
            "/api/v1/ai/settings",
            get(ai::get_settings).put(ai::put_settings),
        )
        .route("/api/v1/ai/duplicates", get(ai::duplicates))
        .route("/api/v1/ai/payroll-anomalies", get(ai::payroll_anomalies))
        .route(
            "/api/v1/ai/attendance-anomalies",
            get(ai::attendance_anomalies),
        )
        .route("/api/v1/ai/attrition", get(ai::attrition))
        .route("/api/v1/ai/skills-gap", post(ai::skills_gap))
        .route("/api/v1/ai/survey-sentiment", post(ai::survey_sentiment))
        .route("/api/v1/ai/case-classify", post(ai::case_classify))
        .route("/api/v1/ai/document-classify", post(ai::document_classify))
        .route(
            "/api/v1/ai/interview-questions",
            post(ai::interview_questions),
        )
        .route("/api/v1/ai/candidate-summary", post(ai::candidate_summary))
        .route("/api/v1/ai/policy-ask", post(ai::policy_ask))
        .route("/api/v1/ai/resume-extract", post(ai::resume_extract))
        .route("/api/v1/ai/letter", post(ai::letter))
        .route(
            "/api/v1/ai/document-intelligence",
            post(ai::document_intelligence),
        )
        .route("/api/v1/ai/nl-report", post(ai::nl_report))
        .route(
            "/api/v1/ai/analytics-explanation",
            get(ai::analytics_explanation),
        )
        .route("/api/v1/ai/workflow-suggest", post(ai::workflow_suggest))
        .route(
            "/api/v1/forms",
            post(builders::create_form).get(builders::list_forms),
        )
        .route(
            "/api/v1/forms/{id}/submissions",
            post(builders::submit_form).get(builders::list_submissions),
        )
        .route("/api/v1/reports/presets", get(builders::list_presets))
        .route("/api/v1/reports/execute", post(builders::execute_report))
        .route(
            "/api/v1/reports",
            post(builders::save_report).get(builders::list_saved_reports),
        )
        .route(
            "/api/v1/reports/{id}/execute",
            post(builders::execute_saved_report),
        )
        .route(
            "/api/v1/dashboards",
            post(builders::create_dashboard).get(builders::list_dashboards),
        )
        .route(
            "/api/v1/dashboards/{id}/execute",
            post(builders::execute_dashboard),
        )
        .route(
            "/api/v1/workflows",
            post(builders::create_workflow).get(builders::list_workflows),
        )
        .route(
            "/api/v1/workflows/{id}/instances",
            post(builders::start_instance),
        )
        .route(
            "/api/v1/workflows/{id}/publish",
            post(builders::publish_workflow),
        )
        .route("/api/v1/workflow-instances", get(builders::list_instances))
        .route(
            "/api/v1/workflow-instances/{id}/history",
            get(builders::instance_history),
        )
        .route(
            "/api/v1/workflow-instances/{id}/advance",
            post(builders::advance_instance),
        )
        .route("/internal/companies/{id}", get(internal_company))
        .route("/internal/tenant-limits", get(internal_tenant_limits))
        .route(
            "/api/v1/platform/organizations",
            get(list_platform_organizations).post(create_platform_organization),
        )
        .route(
            "/api/v1/platform/organizations/{id}",
            get(platform_organization).patch(update_platform_organization),
        )
        .route(
            "/api/v1/platform/organizations/{id}/provision",
            post(provision_platform_organization),
        )
        .route(
            "/api/v1/platform/organizations/{id}/status",
            patch(set_platform_organization_status),
        )
        .route(
            "/api/v1/platform/organizations/{id}/database-health",
            get(platform_organization_health),
        )
        .route(
            "/api/v1/platform/organizations/{id}/usage",
            get(platform_organization_usage),
        )
        .route(
            "/api/v1/platform/organizations/{id}/events",
            get(platform_organization_events),
        )
        .route(
            "/api/v1/platform/organizations/{id}/backups",
            get(list_tenant_backups).post(backup_tenant_database),
        )
        .route(
            "/api/v1/platform/organizations/{id}/restore",
            post(restore_tenant_database),
        )
        .route(
            "/api/v1/platform/organizations/{id}/decommission",
            post(decommission_platform_organization),
        )
        .route("/api/v1/platform/provisioning/jobs", get(provisioning_jobs))
        .route(
            "/api/v1/platform/provisioning/jobs/{id}",
            get(provisioning_job),
        )
        .route(
            "/api/v1/platform/provisioning/jobs/{id}/retry",
            post(retry_provisioning_job),
        )
        .route(
            "/api/v1/platform/provisioning/jobs/{id}/cancel",
            post(cancel_provisioning_job),
        )
        .route("/api/v1/platform/backups", get(platform_backups))
        .route("/api/v1/platform/usage", get(platform_usage))
        .route(
            "/api/v1/platform/security/secrets-status",
            get(platform_secrets_status),
        )
        .route(
            "/api/v1/platform/tenants/{id}/database",
            get(tenant_database),
        )
        .route(
            "/api/v1/platform/tenants/{id}/verify-database",
            post(verify_tenant_database),
        )
        .route("/api/v1/platform/migrations", get(list_migration_runs))
        .route(
            "/api/v1/platform/migrations/tenants/{id}",
            post(migrate_one_tenant),
        )
        .route("/api/v1/platform/migrations/all", post(migrate_all_tenants))
        .route(
            "/api/v1/platform/database-servers",
            get(platform_database_servers).post(register_database_server),
        )
        .route(
            "/api/v1/platform/database-servers/{tenant_id}",
            axum::routing::patch(set_database_server_status),
        )
        .route("/api/v1/platform/audit-logs", get(platform_audit_logs))
        .route(
            "/api/v1/platform/audit-logs/export",
            get(platform_audit_logs_export),
        )
        .route("/api/v1/platform/openapi.json", get(platform_openapi))
        .route(
            "/api/v1/platform/service-health",
            get(platform_service_health),
        )
        .route("/api/v1/platform/settings", get(list_platform_settings))
        .route(
            "/api/v1/platform/settings/{key}",
            axum::routing::put(upsert_platform_setting).delete(delete_platform_setting),
        )
        .route(
            "/api/v1/platform/support/access-grants",
            get(list_support_access_grants).post(create_support_access_grant),
        )
        .route(
            "/api/v1/platform/support/access-grants/{id}",
            axum::routing::delete(revoke_support_access_grant),
        )
        .route(
            "/api/v1/platform/invoices",
            get(list_invoices).post(create_invoice),
        )
        .route(
            "/api/v1/platform/invoices/{id}",
            get(invoice).patch(update_invoice_status),
        )
        .route(
            "/api/v1/platform/invoices/{id}/payments",
            post(record_invoice_payment),
        )
        .route("/api/v1/platform/modules", get(list_product_modules))
        .route(
            "/api/v1/platform/modules/{code}",
            axum::routing::patch(set_module_enabled),
        )
        .route(
            "/api/v1/platform/module-assignments",
            get(list_tenant_module_assignments),
        )
        .route(
            "/api/v1/platform/module-assignments/{tenant_id}/{code}",
            axum::routing::put(set_tenant_module_assignment),
        )
        .route(
            "/api/v1/platform/support/tickets",
            get(list_support_tickets).post(create_support_ticket),
        )
        .route(
            "/api/v1/platform/support/tickets/{id}",
            get(support_ticket).patch(update_support_ticket),
        )
        .route(
            "/api/v1/platform/support/tickets/{id}/comments",
            get(list_ticket_comments).post(add_ticket_comment),
        )
        .route(
            "/api/v1/platform/announcements",
            get(list_announcements).post(create_announcement),
        )
        .route("/api/v1/platform/subscriptions", get(list_subscriptions))
        .route(
            "/api/v1/platform/subscriptions/{id}",
            axum::routing::put(upsert_subscription),
        )
        .nest("/api/v1/platform/studio", crate::control_plane::routes())
        .route(
            "/api/v1/platform/dashboard/stats",
            get(platform_dashboard_stats),
        )
        .route(
            "/api/v1/platform/tenant-admins",
            get(platform_tenant_admins),
        )
        .route(
            "/api/v1/platform/tenant-admins/update",
            patch(platform_update_tenant_admin),
        )
        .route(
            "/api/v1/platform/tenant-admins/reset-password",
            post(platform_reset_tenant_admin_password),
        )
        .route(
            "/api/v1/platform/incidents",
            get(list_platform_incidents).post(create_platform_incident),
        )
        .route(
            "/api/v1/platform/incidents/{id}",
            axum::routing::patch(update_platform_incident),
        )
        .layer(axum::middleware::from_fn_with_state(
            db.clone(),
            platform_perm_middleware,
        ))
        .layer(axum::middleware::from_fn(
            hrms_database::tenant_db_middleware,
        ))
        .layer(axum::extract::DefaultBodyLimit::max(2 * 1024 * 1024))
        .layer(axum::middleware::from_fn(hrms_common::request_log))
        .layer(axum::middleware::from_fn(hrms_common::request_timeout))
        .layer(Extension(db))
        .layer(Extension(jwt))
        .layer(Extension(InternalToken(internal_token)))
        .layer(Extension(hrms_database::TenantCache::from_env()))
        // TenantPools must be inside the router as well as in main(): without
        // it the middleware (and its entitlement checks) silently no-ops,
        // which is how tests missed entitlement regressions. main() layers
        // its own pools around this; both wrap the same master pool.
        .layer(Extension(pools))
}

/// Prometheus-style pool/database metrics for observability dashboards.
async fn metrics(Extension(db): Extension<Db>) -> String {
    let size = db.size();
    let idle = db.num_idle();
    format!(
        "# TYPE hrms_db_pool_connections gauge\\nhrms_db_pool_connections {size}\\n# TYPE hrms_db_pool_idle gauge\\nhrms_db_pool_idle {idle}\\n"
    )
}

#[derive(Serialize)]
struct ServiceHealthRow {
    service: &'static str,
    port: u16,
    url: String,
    status: String,
}

const SERVICES: &[(&str, u16)] = &[
    ("gateway", 8080),
    ("auth", 8081),
    ("organization", 8082),
    ("employee", 8083),
    ("leave", 8084),
    ("notification", 8085),
    ("attendance", 8086),
    ("payroll", 8087),
    ("recruitment", 8088),
    ("performance", 8089),
    ("learning", 8090),
    ("expense", 8091),
    ("servicedesk", 8092),
    ("onboarding", 8093),
];

async fn platform_openapi() -> Json<serde_json::Value> {
    crate::openapi::serve_platform().await
}

async fn organization_openapi() -> Json<serde_json::Value> {
    crate::openapi::serve().await
}

/// Tenant administrators live in each tenant's own database (created at
/// provisioning and managed from that tenant's Users page). This aggregates
/// the admin accounts across tenant databases for the platform console; a
/// tenant that cannot be reached is reported in the count, never fatal.
async fn platform_tenant_admins(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require_platform(&user, &db).await?;
    #[derive(sqlx::FromRow)]
    struct TenantRef {
        id: Uuid,
        slug: String,
        name: String,
    }
    #[derive(sqlx::FromRow)]
    struct AdminRow {
        id: Uuid,
        email: String,
        full_name: String,
        status: String,
        mfa_enabled: bool,
        roles: Vec<String>,
    }
    // Suspended tenants are intentionally offline (pool_for_tenant refuses
    // them), so they are excluded here instead of inflating the
    // "unavailable" count below. Reactivating a tenant brings it back.
    let tenants: Vec<TenantRef> = sqlx::query_as(
        "SELECT id, slug, name FROM org.tenants WHERE slug <> $1 AND status = 'active' ORDER BY name",
    )
    .bind(std::env::var("PLATFORM_TENANT_SLUG").unwrap_or_else(|_| "platform".into()))
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let mut admins: Vec<serde_json::Value> = Vec::new();
    let mut unavailable = 0usize;
    for tenant in &tenants {
        let pool = match hrms_database::pool_for_tenant(&db, tenant.id, 2).await {
            Ok(pool) => pool,
            Err(e) => {
                tracing::warn!(tenant = %tenant.slug, error = %e, "tenant admins pool unavailable");
                unavailable += 1;
                continue;
            }
        };
        let rows: Vec<AdminRow> = sqlx::query_as(
            r#"SELECT u.id, u.email, u.full_name, u.status, u.mfa_enabled,
                      ARRAY(SELECT r.name FROM auth.user_roles ur
                            JOIN auth.roles r ON r.id = ur.role_id
                            WHERE ur.user_id = u.id ORDER BY r.name) AS roles
               FROM auth.users u
               WHERE EXISTS (
                   SELECT 1 FROM auth.user_roles ur
                   JOIN auth.roles r ON r.id = ur.role_id
                   WHERE ur.user_id = u.id AND r.name IN ('tenant_admin', 'super_admin'))
               ORDER BY u.email"#,
        )
        .fetch_all(&pool)
        .await
        .unwrap_or_else(|e| {
            tracing::warn!(tenant = %tenant.slug, error = %e, "tenant admins query failed");
            Vec::new()
        });
        if rows.is_empty() {
            // Distinguish unreachable from merely admin-less by probing once.
            let reachable: bool =
                sqlx::query_scalar::<_, bool>("SELECT true FROM auth.users LIMIT 1")
                    .fetch_optional(&pool)
                    .await
                    .map(|r| r.is_some())
                    .unwrap_or(false);
            if !reachable {
                unavailable += 1;
            }
        }
        for row in rows {
            admins.push(serde_json::json!({
                "id": row.id,
                "tenant_slug": tenant.slug,
                "tenant_name": tenant.name,
                "email": row.email,
                "full_name": row.full_name,
                "status": row.status,
                "mfa_enabled": row.mfa_enabled,
                "roles": row.roles,
            }));
        }
    }
    Ok(Json(ApiResponse::new(serde_json::json!({
        "admins": admins,
        "unavailable_tenants": unavailable,
        "tenants_total": tenants.len(),
    }))))
}

#[derive(Deserialize)]
struct UpdateTenantAdminRequest {
    tenant_slug: String,
    #[serde(default)]
    user_id: Option<Uuid>,
    #[serde(default)]
    new_email: Option<String>,
    #[serde(default)]
    full_name: Option<String>,
    #[serde(default)]
    new_password: Option<String>,
}

/// Platform-initiated edit of a tenant administrator's account (email, name,
/// password) so a mistake made at organisation creation can be corrected. The
/// account lives in the tenant DB, so the edit runs there; a password change
/// also revokes every refresh session.
#[derive(Deserialize)]
struct ResetTenantAdminPasswordRequest {
    tenant_slug: String,
    #[serde(default)]
    user_id: Option<Uuid>,
    new_password: String,
}

/// POST alias used by the tenant-admin password reset UI; delegates to the
/// same update core as PATCH /tenant-admins/update.
async fn platform_reset_tenant_admin_password(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<ResetTenantAdminPasswordRequest>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    platform_update_tenant_admin_inner(
        &user,
        db,
        UpdateTenantAdminRequest {
            tenant_slug: body.tenant_slug,
            user_id: body.user_id,
            new_email: None,
            full_name: None,
            new_password: Some(body.new_password),
        },
    )
    .await
}

async fn platform_update_tenant_admin(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<UpdateTenantAdminRequest>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    platform_update_tenant_admin_inner(&user, db, body).await
}

async fn platform_update_tenant_admin_inner(
    user: &AuthUser,
    db: Db,
    body: UpdateTenantAdminRequest,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require_platform(user, &db).await?;
    let new_email = body
        .new_email
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_lowercase);
    let full_name = body
        .full_name
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned);
    let new_password = body.new_password.filter(|value| !value.is_empty());
    if new_email.is_none() && full_name.is_none() && new_password.is_none() {
        return Err(ApiError::Validation("nothing to update".into()));
    }
    if let Some(email) = &new_email
        && (!email.contains('@') || email.len() > 254)
    {
        return Err(ApiError::Validation("a valid email is required".into()));
    }
    if let Some(password) = &new_password
        && password.len() < 12
    {
        return Err(ApiError::Validation(
            "password must be at least 12 characters".into(),
        ));
    }
    let platform_slug = std::env::var("PLATFORM_TENANT_SLUG").unwrap_or_else(|_| "platform".into());
    if body.tenant_slug == platform_slug {
        return Err(ApiError::Validation(
            "platform workspace accounts are managed from Platform Administration".into(),
        ));
    }
    let tenant_id: Uuid = sqlx::query_scalar("SELECT id FROM org.tenants WHERE slug = $1")
        .bind(&body.tenant_slug)
        .fetch_optional(&db)
        .await
        .map_err(map_db_error)?
        .ok_or(ApiError::NotFound)?;
    let pool = hrms_database::pool_for_tenant(&db, tenant_id, 3).await?;
    let target: Option<(Uuid, String)> = match body.user_id {
        Some(uid) => sqlx::query_as(
            r#"SELECT u.id, u.email FROM auth.users u
               WHERE u.id = $1 AND u.tenant_id = $2
                 AND EXISTS (SELECT 1 FROM auth.user_roles ur JOIN auth.roles r ON r.id = ur.role_id
                             WHERE ur.user_id = u.id AND r.name IN ('tenant_admin', 'super_admin'))"#,
        )
        .bind(uid)
        .bind(tenant_id)
        .fetch_optional(&pool)
        .await
        .map_err(map_db_error)?,
        None => sqlx::query_as(
            r#"SELECT u.id, u.email FROM auth.users u
               WHERE u.tenant_id = $1
                 AND EXISTS (SELECT 1 FROM auth.user_roles ur JOIN auth.roles r ON r.id = ur.role_id
                             WHERE ur.user_id = u.id AND r.name IN ('tenant_admin', 'super_admin'))
               ORDER BY u.created_at LIMIT 1"#,
        )
        .bind(tenant_id)
        .fetch_optional(&pool)
        .await
        .map_err(map_db_error)?,
    };
    let (target_id, old_email) = target.ok_or(ApiError::NotFound)?;
    let hash = match &new_password {
        Some(password) => Some(hrms_security::hash_password(password)?),
        None => None,
    };
    let mut tx = pool.begin().await.map_err(map_db_error)?;
    if let Some(email) = &new_email {
        sqlx::query("UPDATE auth.users SET email = $1 WHERE id = $2 AND tenant_id = $3")
            .bind(email)
            .bind(target_id)
            .bind(tenant_id)
            .execute(&mut *tx)
            .await
            .map_err(|e| match &e {
                sqlx::Error::Database(db_err) if db_err.code().as_deref() == Some("23505") => {
                    ApiError::Conflict(
                        "another account in this tenant already uses that email".into(),
                    )
                }
                _ => map_db_error(e),
            })?;
    }
    if let Some(name) = &full_name {
        sqlx::query("UPDATE auth.users SET full_name = $1 WHERE id = $2 AND tenant_id = $3")
            .bind(name)
            .bind(target_id)
            .bind(tenant_id)
            .execute(&mut *tx)
            .await
            .map_err(map_db_error)?;
    }
    if let Some(hash) = &hash {
        sqlx::query(
            "UPDATE auth.users SET password_hash = $1, password_changed_at = now(),
                failed_attempts = 0, locked_until = NULL
             WHERE id = $2 AND tenant_id = $3",
        )
        .bind(hash)
        .bind(target_id)
        .bind(tenant_id)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
        sqlx::query("UPDATE auth.refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL")
            .bind(target_id)
            .execute(&mut *tx)
            .await
            .map_err(map_db_error)?;
    }
    tx.commit().await.map_err(map_db_error)?;
    let (email, name): (String, String) =
        sqlx::query_as("SELECT email, full_name FROM auth.users WHERE id = $1 AND tenant_id = $2")
            .bind(target_id)
            .bind(tenant_id)
            .fetch_one(&pool)
            .await
            .map_err(map_db_error)?;
    platform_audit(
        &db,
        user.user_id(),
        "platform.tenant_admin.updated",
        tenant_id,
        serde_json::json!({
            "from_email": old_email,
            "email": email,
            "email_changed": new_email.is_some(),
            "name_changed": full_name.is_some(),
            "password_changed": hash.is_some(),
        }),
    )
    .await;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "tenant_slug": body.tenant_slug,
        "user_id": target_id,
        "email": email,
        "full_name": name,
        "password_changed": hash.is_some(),
    }))))
}

async fn platform_service_health(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<ServiceHealthRow>>>> {
    require_platform(&user, &db).await?;
    // Probe topology: SERVICE_PROBE_HOST wins; inside a container the compose
    // DNS names (service keys) resolve directly on the service network —
    // routing via host.docker.internal + published ports made healthy
    // services report unreachable on engines without host-gateway routing.
    // On a bare host (cargo run) the services listen on localhost.
    let override_host = std::env::var("SERVICE_PROBE_HOST").ok();
    let in_container = std::path::Path::new("/.dockerenv").exists();
    let mut handles = Vec::with_capacity(SERVICES.len());
    for (name, port) in SERVICES {
        let host = override_host.clone().unwrap_or_else(|| {
            if in_container {
                name.to_string()
            } else {
                "localhost".to_string()
            }
        });
        let service = *name;
        let port = *port;
        handles.push(tokio::spawn(async move {
            let url = format!("http://{host}:{port}/health/live");
            let probe =
                tokio::time::timeout(std::time::Duration::from_millis(800), reqwest::get(&url))
                    .await;
            let status = match probe {
                Ok(Ok(response)) => {
                    if response.status().is_success() {
                        "healthy".to_string()
                    } else {
                        format!("unhealthy ({})", response.status())
                    }
                }
                Ok(Err(_)) => "unreachable".to_string(),
                Err(_) => "timeout".to_string(),
            };
            ServiceHealthRow {
                service,
                port,
                url: format!("http://{host}:{port}"),
                status,
            }
        }));
    }
    let mut rows = Vec::with_capacity(handles.len());
    for handle in handles {
        match handle.await {
            Ok(row) => rows.push(row),
            Err(_) => rows.push(ServiceHealthRow {
                service: "unknown",
                port: 0,
                url: String::new(),
                status: "unreachable".to_string(),
            }),
        }
    }
    Ok(Json(ApiResponse::new(rows)))
}

/// Subscription lifecycle worker (spawned from main, ticks every minute):
/// expires trials, cancels at period end, and renews active subscriptions by
/// issuing the next invoice and extending the period. Free plans (price 0)
/// renew without an invoice.
/// Billable headcount for per-employee billing: active + probation employee
/// rows in the tenant's own database (the seat-cap definition, so an
/// employee is never billed twice).
async fn count_billable_employees(master: &Db, tenant_id: Uuid) -> Result<i64, ApiError> {
    let pool = hrms_database::pool_for_tenant(master, tenant_id, 2).await?;
    let count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM emp.employees WHERE tenant_id = $1 AND status IN ('active', 'probation')",
    )
    .bind(tenant_id)
    .fetch_one(&pool)
    .await
    .map_err(map_db_error)?;
    Ok(count)
}

pub async fn subscription_lifecycle_tick(db: &Db) {
    // Expired trials.
    if let Ok(rows) = sqlx::query_as::<_, (Uuid, String)>(
        "UPDATE shared.tenant_subscription_plans SET status = 'expired', updated_at = now() \
         WHERE status = 'trial' AND trial_ends_at IS NOT NULL AND trial_ends_at < now() \
         RETURNING tenant_id, plan",
    )
    .fetch_all(db)
    .await
    {
        for (tenant_id, plan) in rows {
            tracing::info!(%tenant_id, %plan, "trial expired by lifecycle worker");
            let _ = sqlx::query(
                "INSERT INTO shared.platform_audit_logs (actor_id, action, target_type, target_id, metadata) \
                 VALUES (NULL, 'platform.subscription.trial_expired', 'organisation', $1, $2)",
            )
            .bind(tenant_id)
            .bind(serde_json::json!({ "plan": plan }))
            .execute(db)
            .await;
        }
    }

    // Period-end handling for active subscriptions.
    let due: Vec<(Uuid, String, bool, Option<chrono::DateTime<Utc>>)> = sqlx::query_as(
        r#"SELECT s.tenant_id, s.plan, s.cancel_at_period_end, s.period_ends_at
           FROM shared.tenant_subscription_plans s
           WHERE s.status = 'active' AND s.period_ends_at IS NOT NULL AND s.period_ends_at < now()
           LIMIT 100"#,
    )
    .fetch_all(db)
    .await
    .unwrap_or_default();

    for (tenant_id, plan, cancel_at_end, period_end) in due {
        if cancel_at_end {
            let _ = sqlx::query(
                "UPDATE shared.tenant_subscription_plans SET status = 'cancelled', updated_at = now() WHERE tenant_id = $1 AND status = 'active'",
            )
            .bind(tenant_id)
            .execute(db)
            .await;
            let _ = sqlx::query(
                "INSERT INTO shared.platform_audit_logs (actor_id, action, target_type, target_id, metadata) \
                 VALUES (NULL, 'platform.subscription.cancelled_at_period_end', 'organisation', $1, $2)",
            )
            .bind(tenant_id)
            .bind(serde_json::json!({ "plan": plan }))
            .execute(db)
            .await;
            continue;
        }
        let Some(period_end) = period_end else {
            continue;
        };
        let pricing: Option<(i32, String, String, String)> = sqlx::query_as(
            "SELECT price_cents, currency, interval, billing_model FROM shared.subscription_plans WHERE code = $1",
        )
        .bind(&plan)
        .fetch_optional(db)
        .await
        .ok()
        .flatten();
        let (price_cents, currency, interval, billing_model) =
            pricing.unwrap_or_else(|| (0, "INR".into(), "month".into(), "flat".into()));
        // Per-employee plans bill by the live billable headcount (active +
        // probation, the seat-cap definition). If the tenant database cannot
        // be counted, skip this tick entirely rather than invoicing wrong.
        let (amount_cents, billable_employees): (i64, Option<i64>) =
            if billing_model == "per_employee" {
                match count_billable_employees(db, tenant_id).await {
                    Ok(count) => (i64::from(price_cents) * count, Some(count)),
                    Err(error) => {
                        tracing::warn!(%tenant_id, %error, "skipping renewal: cannot count billable employees");
                        continue;
                    }
                }
            } else {
                (i64::from(price_cents), None)
            };
        let next_end = match interval.as_str() {
            "year" => period_end + chrono::Duration::days(365),
            "week" => period_end + chrono::Duration::days(7),
            "day" => period_end + chrono::Duration::days(1),
            _ => period_end + chrono::Duration::days(30),
        };
        let mut tx = match db.begin().await {
            Ok(tx) => tx,
            Err(_) => continue,
        };
        if amount_cents > 0 {
            let _ = sqlx::query(
                r#"INSERT INTO shared.subscription_invoices (tenant_id, plan, amount, currency, status, provider, reference, due_date)
                   VALUES ($1, $2, $3::numeric / 100, $4, 'issued', 'manual', 'auto-renewal', CURRENT_DATE + 7)"#,
            )
            .bind(tenant_id)
            .bind(&plan)
            .bind(amount_cents)
            .bind(&currency)
            .execute(&mut *tx)
            .await;
        }
        let _ = sqlx::query(
            "UPDATE shared.tenant_subscription_plans SET period_ends_at = $2, updated_at = now() WHERE tenant_id = $1 AND status = 'active'",
        )
        .bind(tenant_id)
        .bind(next_end)
        .execute(&mut *tx)
        .await;
        let _ = tx.commit().await;
        let _ = sqlx::query(
            "INSERT INTO shared.platform_audit_logs (actor_id, action, target_type, target_id, metadata) \
             VALUES (NULL, 'platform.subscription.renewed', 'organisation', $1, $2)",
        )
        .bind(tenant_id)
        .bind(serde_json::json!({
            "plan": plan,
            "invoice_amount_cents": amount_cents,
            "billing_model": billing_model,
            "billable_employees": billable_employees,
        }))
        .execute(db)
        .await;
    }
}

/// Real SaaS aggregates for the platform dashboard. Every number is a live
/// count over control-plane tables; a failed query is an error, never a zero.
async fn platform_dashboard_stats(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require_platform(&user, &db).await?;
    let stats: serde_json::Value = sqlx::query_scalar(
        r#"SELECT json_build_object(
            'tenants_total', (SELECT count(*) FROM org.tenants WHERE slug <> 'platform'),
            'tenants_active', (SELECT count(*) FROM org.tenants WHERE status = 'active' AND slug <> 'platform'),
            'tenants_suspended', (SELECT count(*) FROM org.tenants WHERE status = 'suspended'),
            'tenants_by_lifecycle', COALESCE((SELECT json_object_agg(lifecycle_state, n) FROM (
                SELECT lifecycle_state, count(*)::text AS n FROM org.tenants
                WHERE slug <> 'platform' GROUP BY lifecycle_state) s), '{}'::json),
            'tenants_new_30d', (SELECT count(*) FROM org.tenants WHERE slug <> 'platform' AND registered_at > now() - interval '30 days'),
            'provisioning_failed', (SELECT count(*) FROM shared.provisioning_jobs WHERE status = 'failed'),
            'provisioning_pending', (SELECT count(*) FROM shared.provisioning_jobs WHERE status IN ('pending','running','validating','provisioning_server','applying_migrations','verifying')),
            'subscriptions_active', (SELECT count(*) FROM shared.tenant_subscription_plans WHERE status = 'active'),
            'mrr_cents', COALESCE((SELECT sum(p.price_cents) FROM shared.tenant_subscription_plans s
                JOIN shared.subscription_plans p ON p.code = s.plan
                WHERE s.status = 'active' AND p.interval = 'month'), 0),
            'arr_cents', COALESCE((SELECT sum(p.price_cents) * 12 FROM shared.tenant_subscription_plans s
                JOIN shared.subscription_plans p ON p.code = s.plan
                WHERE s.status = 'active' AND p.interval = 'month'), 0)
                + COALESCE((SELECT sum(p.price_cents) FROM shared.tenant_subscription_plans s
                JOIN shared.subscription_plans p ON p.code = s.plan
                WHERE s.status = 'active' AND p.interval = 'year'), 0),
            'module_activations', (SELECT count(*) FROM shared.tenant_module_assignments WHERE enabled),
            'subscriptions_trial', (SELECT count(*) FROM shared.tenant_subscription_plans WHERE status = 'trial'),
            'subscriptions_expired', (SELECT count(*) FROM shared.tenant_subscription_plans WHERE status = 'expired'),
            'renewals_due_14d', (SELECT count(*) FROM shared.tenant_subscription_plans
                WHERE period_ends_at IS NOT NULL AND period_ends_at <= now() + interval '14 days' AND period_ends_at > now() - interval '7 days'),
            'invoices_paid_cents', COALESCE((SELECT sum(amount) FROM shared.subscription_payments WHERE status = 'recorded'), 0),
            'invoices_outstanding', (SELECT count(*) FROM shared.subscription_invoices WHERE status = 'issued'),
            'invoices_failed', (SELECT count(*) FROM shared.subscription_invoices WHERE status = 'failed'),
            'invoices_overdue_amount', COALESCE((SELECT sum(amount) FROM shared.subscription_invoices WHERE status = 'issued' AND due_date < CURRENT_DATE), 0),
            'modules_available', (SELECT count(*) FROM shared.product_modules WHERE enabled),
            'module_requests_pending', (SELECT count(*) FROM shared.module_requests WHERE status = 'pending'),
            'servers_total', (SELECT count(*) FROM shared.database_servers),
            'servers_healthy', (SELECT count(*) FROM shared.database_servers WHERE status = 'active'),
            'tenant_databases', (SELECT count(*) FROM shared.tenant_databases WHERE status = 'active'),
            'storage_bytes', COALESCE((SELECT sum(value) FROM shared.tenant_resource_usage WHERE metric = 'database_size_bytes'), 0),
            'support_open', (SELECT count(*) FROM shared.support_tickets WHERE status NOT IN ('closed','resolved')),
            'incidents_open', (SELECT count(*) FROM shared.platform_incidents WHERE status <> 'resolved'),
            'migrations_failed', (SELECT count(*) FROM shared.tenant_migration_runs WHERE status = 'failed')
        )"#,
    )
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    // The SQL above sums flat plan prices; per-employee plans must be scaled
    // by each tenant's live billable headcount (counted in the tenant DBs,
    // so this runs as a small follow-up instead of one giant cross-DB sum).
    let mut stats = stats;
    let per_seat: Vec<(Uuid, i32, String)> = sqlx::query_as(
        r#"SELECT s.tenant_id, p.price_cents, p.interval
           FROM shared.tenant_subscription_plans s
           JOIN shared.subscription_plans p ON p.code = s.plan
           WHERE s.status = 'active' AND p.billing_model = 'per_employee'"#,
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    for (tenant_id, price_cents, interval) in per_seat {
        let Ok(count) = count_billable_employees(&db, tenant_id).await else {
            continue;
        };
        // delta over the flat single-seat amount already included in the SQL.
        let delta = i64::from(price_cents) * (count - 1).max(0);
        if delta == 0 {
            continue;
        }
        if let Some(obj) = stats.as_object_mut() {
            if interval == "month" {
                if let Some(mrr) = obj.get_mut("mrr_cents").and_then(|v| v.as_i64()) {
                    obj.insert("mrr_cents".into(), serde_json::json!(mrr + delta));
                }
                if let Some(arr) = obj.get_mut("arr_cents").and_then(|v| v.as_i64()) {
                    obj.insert("arr_cents".into(), serde_json::json!(arr + delta * 12));
                }
            } else if interval == "year"
                && let Some(arr) = obj.get_mut("arr_cents").and_then(|v| v.as_i64())
            {
                obj.insert("arr_cents".into(), serde_json::json!(arr + delta));
            }
        }
    }
    Ok(Json(ApiResponse::new(stats)))
}

#[derive(Serialize, sqlx::FromRow)]
struct PlatformIncidentRow {
    id: Uuid,
    title: String,
    severity: String,
    status: String,
    service: Option<String>,
    detail: Option<String>,
    created_at: DateTime<Utc>,
}

async fn list_platform_incidents(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<PlatformIncidentRow>>>> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, PlatformIncidentRow>(
        "SELECT id, title, severity, status, service, detail, created_at FROM shared.platform_incidents ORDER BY created_at DESC LIMIT 100",
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

#[derive(Deserialize)]
struct CreateIncidentRequest {
    title: String,
    #[serde(default)]
    severity: Option<String>,
    service: Option<String>,
    detail: Option<String>,
}

async fn create_platform_incident(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateIncidentRequest>,
) -> ApiResult<(StatusCode, Json<ApiResponse<PlatformIncidentRow>>)> {
    require_platform(&user, &db).await?;
    let severity = body.severity.as_deref().unwrap_or("minor");
    if !matches!(severity, "minor" | "major" | "critical") {
        return Err(ApiError::Validation(
            "severity must be minor, major or critical".into(),
        ));
    }
    let row = sqlx::query_as::<_, PlatformIncidentRow>(
        r#"INSERT INTO shared.platform_incidents (title, severity, service, detail, created_by)
           VALUES ($1,$2,$3,$4,$5)
           RETURNING id, title, severity, status, service, detail, created_at"#,
    )
    .bind(non_empty(&body.title, "title")?)
    .bind(severity)
    .bind(&body.service)
    .bind(&body.detail)
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    platform_audit(
        &db,
        user.user_id(),
        "platform.incident_created",
        row.id,
        serde_json::json!({ "title": row.title }),
    )
    .await;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

#[derive(Deserialize)]
struct UpdateIncidentRequest {
    status: String,
}

async fn update_platform_incident(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<UpdateIncidentRequest>,
) -> ApiResult<Json<ApiResponse<PlatformIncidentRow>>> {
    require_platform(&user, &db).await?;
    if !matches!(body.status.as_str(), "acknowledged" | "resolved" | "open") {
        return Err(ApiError::Validation(
            "status must be open, acknowledged or resolved".into(),
        ));
    }
    let row = sqlx::query_as::<_, PlatformIncidentRow>(
        r#"UPDATE shared.platform_incidents
           SET status = $2, acknowledged_by = CASE WHEN $2 = 'acknowledged' THEN $3 ELSE acknowledged_by END,
               resolved_at = CASE WHEN $2 = 'resolved' THEN now() ELSE resolved_at END,
               updated_at = now()
           WHERE id = $1
           RETURNING id, title, severity, status, service, detail, created_at"#,
    )
    .bind(id)
    .bind(&body.status)
    .bind(user.user_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    platform_audit(
        &db,
        user.user_id(),
        "platform.incident_updated",
        id,
        serde_json::json!({ "status": body.status }),
    )
    .await;
    Ok(Json(ApiResponse::new(row)))
}

/// Liveness: process up only. readyz verifies the database.
async fn healthz() -> StatusCode {
    StatusCode::OK
}
async fn readyz(Extension(db): Extension<Db>) -> StatusCode {
    if health(&db).await {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    }
}

// ------------------------------------------------------------ platform control plane
// These handlers run against the master database and are reserved for the
// platform role. Tenant HR roles never see another organisation here.

async fn platform_audit(
    db: &Db,
    actor: Uuid,
    action: &str,
    target: Uuid,
    metadata: serde_json::Value,
) {
    if let Err(error) = sqlx::query(
        "INSERT INTO shared.platform_audit_logs (actor_id, action, target_type, target_id, metadata)
         VALUES ($1, $2, 'organisation', $3, $4)",
    )
    .bind(actor)
    .bind(action)
    .bind(target)
    .bind(metadata)
    .execute(db)
    .await
    {
        tracing::error!(%error, action, "platform audit write failed");
    }
}
