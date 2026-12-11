use axum::extract::{Extension, Path};
use axum::http::StatusCode;
use axum::routing::{get, patch, post};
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

mod billing;
mod settings;
mod support;
mod tenant;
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
            "/api/v1/organization/departments",
            post(create_department).get(list_departments),
        )
        .route("/internal/companies/{id}", get(internal_company))
        .route(
            "/api/v1/platform/organizations",
            get(list_platform_organizations).post(create_platform_organization),
        )
        .route(
            "/api/v1/platform/organizations/{id}",
            get(platform_organization),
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
            get(platform_database_servers),
        )
        .route("/api/v1/platform/audit-logs", get(platform_audit_logs))
        .route("/api/v1/platform/openapi.json", get(platform_openapi))
        .route(
            "/api/v1/platform/service-health",
            get(platform_service_health),
        )
        .route("/api/v1/platform/settings", get(list_platform_settings))
        .route(
            "/api/v1/platform/settings/{key}",
            axum::routing::put(upsert_platform_setting),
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
        .route("/api/v1/platform/invoices/{id}", get(invoice))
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
        .layer(axum::middleware::from_fn(
            hrms_database::tenant_db_middleware,
        ))
        .layer(Extension(db))
        .layer(Extension(jwt))
        .layer(Extension(InternalToken(internal_token)))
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
    crate::openapi::handle(crate::openapi::spec(
        "platform",
        env!("CARGO_PKG_VERSION"),
        &[
            "/api/v1/platform/organizations",
            "/api/v1/platform/organizations/{id}",
            "/api/v1/platform/organizations/{id}/provision",
            "/api/v1/platform/organizations/{id}/status",
            "/api/v1/platform/organizations/{id}/database-health",
            "/api/v1/platform/provisioning/jobs",
            "/api/v1/platform/provisioning/jobs/{id}",
            "/api/v1/platform/provisioning/jobs/{id}/retry",
            "/api/v1/platform/tenants/{id}/database",
            "/api/v1/platform/tenants/{id}/verify-database",
            "/api/v1/platform/migrations",
            "/api/v1/platform/migrations/tenants/{id}",
            "/api/v1/platform/migrations/all",
            "/api/v1/platform/database-servers",
            "/api/v1/platform/audit-logs",
            "/api/v1/platform/service-health",
            "/api/v1/platform/settings",
            "/api/v1/platform/settings/{key}",
            "/api/v1/platform/subscriptions",
            "/api/v1/platform/subscriptions/{id}",
            "/api/v1/platform/invoices",
            "/api/v1/platform/modules",
            "/api/v1/platform/modules/{code}",
            "/api/v1/platform/module-assignments",
            "/api/v1/platform/module-assignments/{tenant_id}/{code}",
            "/api/v1/platform/support/tickets",
            "/api/v1/platform/support/tickets/{id}",
            "/api/v1/platform/support/tickets/{id}/comments",
            "/api/v1/platform/support/access-grants",
            "/api/v1/platform/support/access-grants/{id}",
            "/api/v1/platform/announcements",
            "/api/v1/organization/companies",
            "/api/v1/organization/departments",
        ],
    ))
    .await
}

async fn platform_service_health(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<ServiceHealthRow>>>> {
    require_platform(&user, &db).await?;
    let mut rows = Vec::with_capacity(SERVICES.len());
    for (name, port) in SERVICES {
        // Local dev and docker-compose both expose services on localhost.
        let url = format!("http://localhost:{port}/health/live");
        let probe =
            tokio::time::timeout(std::time::Duration::from_millis(800), reqwest::get(&url)).await;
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
        rows.push(ServiceHealthRow {
            service: name,
            port: *port,
            url: format!("http://localhost:{port}"),
            status,
        });
    }
    Ok(Json(ApiResponse::new(rows)))
}

async fn healthz(Extension(db): Extension<Db>) -> StatusCode {
    if health(&db).await {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    }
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
