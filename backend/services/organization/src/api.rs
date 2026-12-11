use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, PageRequest, non_empty};
use hrms_database::{
    Db, health, map_db_error, migrate_tenant_database, pool_for_tenant, provision_tenant_database,
    schema_version,
};
use hrms_security::{AuthUser, InternalAuth, InternalToken, JwtConfig, hash_password, require};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Deserialize)]
struct CompanyRequest {
    name: String,
    country_code: String,
}

#[derive(Debug, Deserialize)]
struct DepartmentRequest {
    company_id: Uuid,
    name: String,
    code: String,
    parent_id: Option<Uuid>,
}

#[derive(Debug, Deserialize)]
struct CompanyQuery {
    #[serde(flatten)]
    page: PageRequest,
}

#[derive(Debug, Deserialize)]
struct DepartmentQuery {
    company_id: Option<Uuid>,
    #[serde(flatten)]
    page: PageRequest,
}

#[derive(Debug, Deserialize)]
struct InternalTenant {
    tenant_id: Uuid,
}

#[derive(Serialize, FromRow)]
struct Company {
    id: Uuid,
    name: String,
    country_code: String,
    created_at: DateTime<Utc>,
}

#[derive(Serialize, FromRow)]
struct Department {
    id: Uuid,
    company_id: Uuid,
    parent_id: Option<Uuid>,
    name: String,
    code: String,
    effective_from: chrono::NaiveDate,
    created_at: DateTime<Utc>,
}

#[derive(Serialize, FromRow)]
struct PlatformOrganization {
    id: Uuid,
    name: String,
    slug: String,
    status: String,
    db_name: Option<String>,
    db_status: Option<String>,
    last_error: Option<String>,
    server_provider: Option<String>,
    server_host: Option<String>,
    server_port: Option<i32>,
    server_status: Option<String>,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
struct CreateOrganizationRequest {
    name: String,
    slug: String,
    admin_email: String,
    admin_full_name: String,
    admin_password: String,
}

#[derive(Debug, Deserialize)]
struct OrganizationStatusRequest {
    status: String,
}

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

#[derive(Serialize, FromRow)]
struct SupportAccessGrantRow {
    id: Uuid,
    tenant_id: Uuid,
    organisation: String,
    granted_to: Uuid,
    scopes: serde_json::Value,
    reason: String,
    expires_at: DateTime<Utc>,
    revoked_at: Option<DateTime<Utc>>,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
struct SupportAccessGrantBody {
    tenant_id: Uuid,
    #[serde(default)]
    scopes: Vec<String>,
    reason: String,
    expires_in_minutes: i64,
}

async fn list_support_access_grants(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<SupportAccessGrantRow>>>> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, SupportAccessGrantRow>(
        r#"SELECT g.id, g.tenant_id, t.name AS organisation, g.granted_to, g.scopes,
                  g.reason, g.expires_at, g.revoked_at, g.created_at
           FROM shared.support_access_grants g
           JOIN org.tenants t ON t.id = g.tenant_id
           ORDER BY g.created_at DESC LIMIT 200"#,
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn create_support_access_grant(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<SupportAccessGrantBody>,
) -> ApiResult<(StatusCode, Json<ApiResponse<SupportAccessGrantRow>>)> {
    require_platform(&user, &db).await?;
    let reason = non_empty(&body.reason, "reason")?.to_owned();
    if !(5..=1440).contains(&body.expires_in_minutes) {
        return Err(ApiError::Validation(
            "expires_in_minutes must be between 5 and 1440".into(),
        ));
    }
    let scopes = if body.scopes.is_empty() {
        vec!["tickets.view".to_string()]
    } else {
        body.scopes.clone()
    };
    let row = sqlx::query_as::<_, SupportAccessGrantRow>(
        r#"INSERT INTO shared.support_access_grants (tenant_id, granted_to, scopes, reason, expires_at)
           VALUES ($1, $2, $3, $4, now() + ($5::int * interval '1 minute'))
           RETURNING id, tenant_id,
                     (SELECT name FROM org.tenants WHERE id = $1) AS organisation,
                     granted_to, scopes, reason, expires_at, revoked_at, created_at"#,
    )
    .bind(body.tenant_id)
    .bind(user.user_id())
    .bind(serde_json::json!(scopes))
    .bind(&reason)
    .bind(body.expires_in_minutes)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    platform_audit(
        &db,
        user.user_id(),
        "platform.support.access_granted",
        body.tenant_id,
        serde_json::json!({ "reason": reason, "scopes": scopes, "expires_in_minutes": body.expires_in_minutes }),
    )
    .await;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn revoke_support_access_grant(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    require_platform(&user, &db).await?;
    let affected = sqlx::query(
        "UPDATE shared.support_access_grants SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL",
    )
    .bind(id)
    .execute(&db)
    .await
    .map_err(map_db_error)?
    .rows_affected();
    if affected == 0 {
        return Err(ApiError::NotFound);
    }
    platform_audit(
        &db,
        user.user_id(),
        "platform.support.access_revoked",
        user.tenant_id(),
        serde_json::json!({ "grant": id }),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Serialize, FromRow)]
struct PlatformSettingRow {
    key: String,
    value: String,
    updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
struct SettingBody {
    value: String,
}

/// Secret-looking keys are refused outright so this endpoint can never become
/// a credential store; secrets belong in deployment environment variables.
fn is_secret_key(key: &str) -> bool {
    let key = key.to_lowercase();
    key.contains("password")
        || key.contains("secret")
        || key.contains("token")
        || key.contains("api_key")
        || key.contains("apikey")
}

async fn list_platform_settings(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<PlatformSettingRow>>>> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, PlatformSettingRow>(
        "SELECT key, value, updated_at FROM shared.platform_settings ORDER BY key",
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn upsert_platform_setting(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(key): Path<String>,
    Json(body): Json<SettingBody>,
) -> ApiResult<StatusCode> {
    require_platform(&user, &db).await?;
    let key = non_empty(&key, "key")?.to_owned();
    if is_secret_key(&key) {
        return Err(ApiError::Validation(
            "secret settings belong in deployment configuration, not this API".into(),
        ));
    }
    sqlx::query(
        r#"INSERT INTO shared.platform_settings (key, value, updated_by)
           VALUES ($1, $2, $3)
           ON CONFLICT (key) DO UPDATE
           SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()"#,
    )
    .bind(&key)
    .bind(body.value.trim())
    .bind(user.user_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    platform_audit(
        &db,
        user.user_id(),
        "platform.setting.updated",
        user.tenant_id(),
        serde_json::json!({ "key": key }),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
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

async fn create_company(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CompanyRequest>,
) -> ApiResult<(StatusCode, Json<ApiResponse<Company>>)> {
    require(&user, "organization.manage")?;
    let name = non_empty(&body.name, "name")?;
    let country = body.country_code.trim().to_uppercase();
    if country.len() != 2 || !country.bytes().all(|b| b.is_ascii_alphabetic()) {
        return Err(ApiError::Validation(
            "country_code must be two letters".into(),
        ));
    }
    let row = sqlx::query_as::<_, Company>(
        r#"INSERT INTO org.companies (tenant_id, name, country_code)
           VALUES ($1, $2, $3) RETURNING id, name, country_code, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(name)
    .bind(country)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn list_companies(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(query): Query<CompanyQuery>,
) -> ApiResult<Json<ApiResponse<Vec<Company>>>> {
    require(&user, "employee.view")?;
    let (_, per_page) = query.page.validated()?;
    let rows = sqlx::query_as::<_, Company>(
        r#"SELECT id, name, country_code, created_at FROM org.companies
           WHERE tenant_id = $1 ORDER BY name LIMIT $2 OFFSET $3"#,
    )
    .bind(user.tenant_id())
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn create_department(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<DepartmentRequest>,
) -> ApiResult<(StatusCode, Json<ApiResponse<Department>>)> {
    require(&user, "organization.manage")?;
    let name = non_empty(&body.name, "name")?;
    let code = non_empty(&body.code, "code")?.to_uppercase();
    let tenant = user.tenant_id();
    let company_exists: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM org.companies WHERE id = $1 AND tenant_id = $2")
            .bind(body.company_id)
            .bind(tenant)
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?;
    if company_exists.is_none() {
        return Err(ApiError::NotFound);
    }
    if let Some(parent) = body.parent_id {
        let valid: Option<Uuid> = sqlx::query_scalar(
            "SELECT id FROM org.departments WHERE id = $1 AND tenant_id = $2 AND company_id = $3",
        )
        .bind(parent)
        .bind(tenant)
        .bind(body.company_id)
        .fetch_optional(&db)
        .await
        .map_err(map_db_error)?;
        if valid.is_none() {
            return Err(ApiError::NotFound);
        }
    }
    let row = sqlx::query_as::<_, Department>(
        r#"INSERT INTO org.departments
           (tenant_id, company_id, parent_id, name, code)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id, company_id, parent_id, name, code, effective_from, created_at"#,
    )
    .bind(tenant)
    .bind(body.company_id)
    .bind(body.parent_id)
    .bind(name)
    .bind(code)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn list_departments(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(query): Query<DepartmentQuery>,
) -> ApiResult<Json<ApiResponse<Vec<Department>>>> {
    require(&user, "employee.view")?;
    let (_, per_page) = query.page.validated()?;
    let rows = sqlx::query_as::<_, Department>(
        r#"SELECT id, company_id, parent_id, name, code, effective_from, created_at
           FROM org.departments
           WHERE tenant_id = $1 AND ($2::uuid IS NULL OR company_id = $2)
           ORDER BY name LIMIT $3 OFFSET $4"#,
    )
    .bind(user.tenant_id())
    .bind(query.company_id)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn internal_company(
    _auth: InternalAuth,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Query(tenant): Query<InternalTenant>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    // Internal callers pass the tenant explicitly; resolve that tenant's database.
    let db = hrms_database::pool_for_tenant(&db, tenant.tenant_id, 5).await?;
    let exists = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS (SELECT 1 FROM org.companies WHERE id = $1 AND tenant_id = $2)",
    )
    .bind(id)
    .bind(tenant.tenant_id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    if !exists {
        return Err(ApiError::NotFound);
    }
    Ok(Json(ApiResponse::new(
        serde_json::json!({ "id": id, "tenant_id": tenant.tenant_id }),
    )))
}

// ------------------------------------------------------------ platform control plane
// These handlers run against the master database and are reserved for the
// platform role. Tenant HR roles never see another organisation here.

const PLATFORM_ORGANIZATION_SELECT: &str = r#"
    SELECT t.id, t.name, t.slug, t.status,
           d.db_name, d.status AS db_status, d.last_error,
           s.provider AS server_provider, s.host AS server_host,
           s.port AS server_port, s.status AS server_status,
           t.created_at
    FROM org.tenants t
    LEFT JOIN shared.tenant_databases d ON d.tenant_id = t.id
    LEFT JOIN shared.database_servers s ON s.tenant_id = t.id
"#;

async fn list_platform_organizations(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<PlatformOrganization>>>> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, PlatformOrganization>(sqlx::AssertSqlSafe(format!(
        "{PLATFORM_ORGANIZATION_SELECT} ORDER BY t.created_at"
    )))
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn platform_organization(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<PlatformOrganization>>> {
    require_platform(&user, &db).await?;
    let row = sqlx::query_as::<_, PlatformOrganization>(sqlx::AssertSqlSafe(format!(
        "{PLATFORM_ORGANIZATION_SELECT} WHERE t.id = $1"
    )))
    .bind(id)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(row)))
}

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

async fn create_platform_organization(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateOrganizationRequest>,
) -> ApiResult<(StatusCode, Json<ApiResponse<PlatformOrganization>>)> {
    require_platform(&user, &db).await?;
    let name = non_empty(&body.name, "name")?.to_owned();
    let slug = validate_slug(&body.slug)?;
    let email = non_empty(&body.admin_email, "admin_email")?.to_lowercase();
    let admin_name = non_empty(&body.admin_full_name, "admin_full_name")?.to_owned();
    if !email.contains('@') || body.admin_password.len() < 12 {
        return Err(ApiError::Validation(
            "valid admin email and 12+ character password required".into(),
        ));
    }

    let tenant_id: Uuid =
        sqlx::query_scalar("INSERT INTO org.tenants (name, slug) VALUES ($1, $2) RETURNING id")
            .bind(&name)
            .bind(&slug)
            .fetch_one(&db)
            .await
            .map_err(|e| match &e {
                sqlx::Error::Database(db_err) if db_err.code().as_deref() == Some("23505") => {
                    ApiError::Conflict("an organisation with this slug already exists".into())
                }
                _ => map_db_error(e),
            })?;

    let tenant_url = provision_tenant_database(&db, tenant_id, &slug).await?;

    let admin_result = create_tenant_admin(
        &tenant_url,
        tenant_id,
        &email,
        &admin_name,
        &body.admin_password,
    )
    .await;
    if let Err(error) = admin_result {
        let _ = sqlx::query(
            "UPDATE shared.tenant_databases SET status = 'failed', last_error = $2, updated_at = now() WHERE tenant_id = $1",
        )
        .bind(tenant_id)
        .bind("initial administrator could not be created")
        .execute(&db)
        .await;
        platform_audit(
            &db,
            user.user_id(),
            "platform.organisation.failed",
            tenant_id,
            serde_json::json!({}),
        )
        .await;
        return Err(error);
    }

    // New organisations start on the standard plan; operators can change it.
    let _ = sqlx::query(
        "INSERT INTO shared.tenant_subscription_plans (tenant_id, plan, status, limits)
         VALUES ($1, 'standard', 'active', '{}') ON CONFLICT (tenant_id) DO NOTHING",
    )
    .bind(tenant_id)
    .execute(&db)
    .await;
    platform_audit(
        &db,
        user.user_id(),
        "platform.organisation.created",
        tenant_id,
        serde_json::json!({ "slug": slug, "admin_email": email }),
    )
    .await;

    let row = sqlx::query_as::<_, PlatformOrganization>(sqlx::AssertSqlSafe(format!(
        "{PLATFORM_ORGANIZATION_SELECT} WHERE t.id = $1"
    )))
    .bind(tenant_id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

/// Creates the first organisation administrator inside the freshly provisioned
/// tenant database. Runs on the tenant connection only.
async fn create_tenant_admin(
    tenant_url: &str,
    tenant_id: Uuid,
    email: &str,
    full_name: &str,
    password: &str,
) -> ApiResult<()> {
    let pool = hrms_database::connect_and_migrate(tenant_url)
        .await
        .map_err(|e| {
            tracing::error!(error = %e, "tenant admin database connect failed");
            ApiError::Internal
        })?;
    let hash = hash_password(password)?;
    let mut tx = pool.begin().await.map_err(map_db_error)?;
    let user_id: Uuid = sqlx::query_scalar(
        "INSERT INTO auth.users (tenant_id, email, full_name, password_hash)
         VALUES ($1, $2, $3, $4) RETURNING id",
    )
    .bind(tenant_id)
    .bind(email)
    .bind(full_name)
    .bind(hash)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let role_id: Uuid = sqlx::query_scalar(
        "SELECT id FROM auth.roles WHERE name = 'tenant_admin' AND tenant_id IS NULL",
    )
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    sqlx::query("INSERT INTO auth.user_roles (user_id, role_id) VALUES ($1, $2)")
        .bind(user_id)
        .bind(role_id)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    pool.close().await;
    Ok(())
}

async fn provision_platform_organization(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<PlatformOrganization>>> {
    require_platform(&user, &db).await?;
    let slug: String = sqlx::query_scalar("SELECT slug FROM org.tenants WHERE id = $1")
        .bind(id)
        .fetch_optional(&db)
        .await
        .map_err(map_db_error)?
        .ok_or(ApiError::NotFound)?;
    ensure_provisionable(&slug)?;
    provision_tenant_database(&db, id, &slug).await?;
    platform_audit(
        &db,
        user.user_id(),
        "platform.organisation.provisioned",
        id,
        serde_json::json!({ "slug": slug }),
    )
    .await;
    let row = sqlx::query_as::<_, PlatformOrganization>(sqlx::AssertSqlSafe(format!(
        "{PLATFORM_ORGANIZATION_SELECT} WHERE t.id = $1"
    )))
    .bind(id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}

async fn set_platform_organization_status(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<OrganizationStatusRequest>,
) -> ApiResult<Json<ApiResponse<PlatformOrganization>>> {
    require_platform(&user, &db).await?;
    let status = body.status.to_lowercase();
    if status != "active" && status != "suspended" {
        return Err(ApiError::Validation(
            "status must be active or suspended".into(),
        ));
    }
    // Protect the default/platform organization from being suspended.
    if status == "suspended" {
        let slug: Option<String> = sqlx::query_scalar("SELECT slug FROM org.tenants WHERE id = $1")
            .bind(id)
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?;
        if let Some(slug) = slug {
            let s = slug.to_lowercase();
            if s == "platform" || s == "default" {
                return Err(ApiError::Validation(
                    "Cannot suspend the default/platform organization.".into(),
                ));
            }
        }
    }
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let updated = sqlx::query("UPDATE org.tenants SET status = $2 WHERE id = $1")
        .bind(id)
        .bind(&status)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?
        .rows_affected();
    if updated == 0 {
        return Err(ApiError::NotFound);
    }
    if status == "suspended" {
        sqlx::query(
            "UPDATE shared.tenant_databases SET status = 'suspended', updated_at = now()
             WHERE tenant_id = $1 AND status = 'active'",
        )
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    } else {
        let db_status: Option<String> =
            sqlx::query_scalar("SELECT status FROM shared.tenant_databases WHERE tenant_id = $1")
                .bind(id)
                .fetch_optional(&mut *tx)
                .await
                .map_err(map_db_error)?;
        match db_status.as_deref() {
            Some("active") | Some("suspended") => {
                sqlx::query(
                    "UPDATE shared.tenant_databases SET status = 'active', updated_at = now() WHERE tenant_id = $1",
                )
                .bind(id)
                .execute(&mut *tx)
                .await
                .map_err(map_db_error)?;
            }
            _ => {
                return Err(ApiError::Conflict(
                    "database is not provisioned; provision it before activating".into(),
                ));
            }
        }
    }
    tx.commit().await.map_err(map_db_error)?;
    platform_audit(
        &db,
        user.user_id(),
        "platform.organisation.status",
        id,
        serde_json::json!({ "status": status }),
    )
    .await;
    let row = sqlx::query_as::<_, PlatformOrganization>(sqlx::AssertSqlSafe(format!(
        "{PLATFORM_ORGANIZATION_SELECT} WHERE t.id = $1"
    )))
    .bind(id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}

#[derive(Serialize, FromRow)]
struct ProvisioningJobRow {
    id: Uuid,
    tenant_id: Uuid,
    organisation: String,
    status: String,
    step: String,
    attempts: i32,
    error: Option<String>,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
    finished_at: Option<DateTime<Utc>>,
}

#[derive(Serialize, FromRow)]
struct TenantDatabaseRow {
    tenant_id: Uuid,
    db_name: String,
    status: String,
    last_error: Option<String>,
    updated_at: DateTime<Utc>,
}

#[derive(Serialize, FromRow)]
struct MigrationRunRow {
    id: Uuid,
    tenant_id: Uuid,
    organisation: String,
    status: String,
    from_version: Option<i64>,
    to_version: Option<i64>,
    error: Option<String>,
    created_at: DateTime<Utc>,
    finished_at: Option<DateTime<Utc>>,
}

const JOB_SELECT: &str = r#"
    SELECT j.id, j.tenant_id, t.name AS organisation, j.status, j.step, j.attempts,
           j.error, j.created_at, j.updated_at, j.finished_at
    FROM shared.provisioning_jobs j
    JOIN org.tenants t ON t.id = j.tenant_id
"#;

async fn provisioning_jobs(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<ProvisioningJobRow>>>> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, ProvisioningJobRow>(sqlx::AssertSqlSafe(format!(
        "{JOB_SELECT} ORDER BY j.created_at DESC LIMIT 200"
    )))
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn provisioning_job(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<ProvisioningJobRow>>> {
    require_platform(&user, &db).await?;
    let row = sqlx::query_as::<_, ProvisioningJobRow>(sqlx::AssertSqlSafe(format!(
        "{JOB_SELECT} WHERE j.id = $1"
    )))
    .bind(id)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(row)))
}

async fn retry_provisioning_job(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<ProvisioningJobRow>>> {
    require_platform(&user, &db).await?;
    let tenant_id: Uuid =
        sqlx::query_scalar("SELECT tenant_id FROM shared.provisioning_jobs WHERE id = $1")
            .bind(id)
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?
            .ok_or(ApiError::NotFound)?;
    let slug: String = sqlx::query_scalar("SELECT slug FROM org.tenants WHERE id = $1")
        .bind(tenant_id)
        .fetch_one(&db)
        .await
        .map_err(map_db_error)?;
    ensure_provisionable(&slug)?;
    provision_tenant_database(&db, tenant_id, &slug).await?;
    let row = sqlx::query_as::<_, ProvisioningJobRow>(sqlx::AssertSqlSafe(format!(
        "{JOB_SELECT} WHERE j.tenant_id = $1 ORDER BY j.created_at DESC LIMIT 1"
    )))
    .bind(tenant_id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}

async fn tenant_database(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<TenantDatabaseRow>>> {
    require_platform(&user, &db).await?;
    let row = sqlx::query_as::<_, TenantDatabaseRow>(
        "SELECT tenant_id, db_name, status, last_error, updated_at
         FROM shared.tenant_databases WHERE tenant_id = $1",
    )
    .bind(id)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(row)))
}

async fn verify_tenant_database(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require_platform(&user, &db).await?;
    let (db_name, db_status): (String, String) =
        sqlx::query_as("SELECT db_name, status FROM shared.tenant_databases WHERE tenant_id = $1")
            .bind(id)
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?
            .ok_or(ApiError::NotFound)?;
    let healthy = match pool_for_tenant(&db, id, 1).await {
        Ok(pool) => {
            let ok = health(&pool).await;
            pool.close().await;
            ok
        }
        Err(_) => false,
    };
    Ok(Json(ApiResponse::new(serde_json::json!({
        "database": db_name,
        "status": db_status,
        "healthy": healthy,
    }))))
}

async fn migrate_one_tenant(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require_platform(&user, &db).await?;
    let version = migrate_tenant_database(&db, id).await?;
    platform_audit(
        &db,
        user.user_id(),
        "platform.tenant.migrated",
        id,
        serde_json::json!({ "schema_version": version }),
    )
    .await;
    Ok(Json(ApiResponse::new(
        serde_json::json!({ "tenant_id": id, "schema_version": version }),
    )))
}

async fn migrate_all_tenants(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require_platform(&user, &db).await?;
    let tenants: Vec<Uuid> =
        sqlx::query_scalar("SELECT tenant_id FROM shared.tenant_databases WHERE status = 'active'")
            .fetch_all(&db)
            .await
            .map_err(map_db_error)?;
    let mut migrated = Vec::new();
    let mut failed = Vec::new();
    for tenant in tenants {
        match migrate_tenant_database(&db, tenant).await {
            Ok(version) => {
                migrated.push(serde_json::json!({ "tenant_id": tenant, "schema_version": version }))
            }
            Err(_) => failed.push(tenant),
        }
    }
    platform_audit(
        &db,
        user.user_id(),
        "platform.tenant.migrate_all",
        user.tenant_id(),
        serde_json::json!({ "migrated": migrated.len(), "failed": failed.len() }),
    )
    .await;
    Ok(Json(ApiResponse::new(
        serde_json::json!({ "migrated": migrated, "failed": failed }),
    )))
}

async fn list_migration_runs(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<MigrationRunRow>>>> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, MigrationRunRow>(
        r#"SELECT m.id, m.tenant_id, t.name AS organisation, m.status,
                  m.from_version, m.to_version, m.error, m.created_at, m.finished_at
           FROM shared.tenant_migration_runs m
           JOIN org.tenants t ON t.id = m.tenant_id
           ORDER BY m.created_at DESC LIMIT 200"#,
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

#[derive(Serialize, FromRow)]
struct DatabaseServerRow {
    tenant_id: Uuid,
    organisation: String,
    provider: String,
    host: String,
    port: i32,
    status: String,
    updated_at: DateTime<Utc>,
}

#[derive(Serialize, FromRow)]
struct PlatformAuditRow {
    id: i64,
    actor_id: Option<Uuid>,
    action: String,
    target_type: String,
    target_id: Option<Uuid>,
    metadata: serde_json::Value,
    created_at: DateTime<Utc>,
}

#[derive(Serialize, FromRow)]
struct SupportTicketRow {
    id: Uuid,
    tenant_id: Option<Uuid>,
    organisation: Option<String>,
    title: String,
    category: String,
    priority: String,
    status: String,
    assignee: Option<String>,
    sla_due_at: Option<DateTime<Utc>>,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
struct SupportTicketBody {
    #[serde(default)]
    tenant_id: Option<Uuid>,
    title: String,
    #[serde(default)]
    description: String,
    #[serde(default = "default_category")]
    category: String,
    #[serde(default = "default_priority")]
    priority: String,
    #[serde(default)]
    assignee: Option<String>,
    #[serde(default)]
    sla_due_at: Option<DateTime<Utc>>,
}

fn default_category() -> String {
    "general".into()
}

fn default_priority() -> String {
    "normal".into()
}

#[derive(Debug, Deserialize)]
struct SupportTicketPatch {
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    priority: Option<String>,
    #[serde(default)]
    assignee: Option<String>,
}

#[derive(Serialize, FromRow)]
struct SupportCommentRow {
    id: Uuid,
    ticket_id: Uuid,
    author: String,
    body: String,
    internal: bool,
    attachment_url: Option<String>,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
struct SupportCommentBody {
    body: String,
    #[serde(default)]
    internal: bool,
    #[serde(default)]
    attachment_url: Option<String>,
}

#[derive(Serialize, FromRow)]
struct AnnouncementRow {
    id: Uuid,
    kind: String,
    title: String,
    body: String,
    starts_at: Option<DateTime<Utc>>,
    ends_at: Option<DateTime<Utc>>,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
struct AnnouncementBody {
    title: String,
    #[serde(default)]
    body: String,
    #[serde(default = "default_kind")]
    kind: String,
    #[serde(default)]
    starts_at: Option<DateTime<Utc>>,
    #[serde(default)]
    ends_at: Option<DateTime<Utc>>,
}

fn default_kind() -> String {
    "announcement".into()
}

const TICKET_SELECT: &str = r#"
    SELECT s.id, s.tenant_id, t.name AS organisation, s.title, s.category,
           s.priority, s.status, s.assignee, s.sla_due_at, s.created_at, s.updated_at
    FROM shared.support_tickets s
    LEFT JOIN org.tenants t ON t.id = s.tenant_id
"#;

async fn list_support_tickets(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<SupportTicketRow>>>> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, SupportTicketRow>(sqlx::AssertSqlSafe(format!(
        "{TICKET_SELECT} ORDER BY s.created_at DESC LIMIT 200"
    )))
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn create_support_ticket(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<SupportTicketBody>,
) -> ApiResult<(StatusCode, Json<ApiResponse<SupportTicketRow>>)> {
    require_platform(&user, &db).await?;
    let title = non_empty(&body.title, "title")?.to_owned();
    let priority = body.priority.to_lowercase();
    if !["low", "normal", "high", "urgent"].contains(&priority.as_str()) {
        return Err(ApiError::Validation("invalid priority".into()));
    }
    let id: Uuid = sqlx::query_scalar(
        r#"INSERT INTO shared.support_tickets
           (tenant_id, title, category, priority, assignee, sla_due_at, description, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id"#,
    )
    .bind(body.tenant_id)
    .bind(&title)
    .bind(body.category.trim())
    .bind(&priority)
    .bind(&body.assignee)
    .bind(body.sla_due_at)
    .bind(body.description.trim())
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    platform_audit(
        &db,
        user.user_id(),
        "platform.support.ticket_created",
        body.tenant_id.unwrap_or(user.tenant_id()),
        serde_json::json!({ "ticket": id, "title": title }),
    )
    .await;
    let row = sqlx::query_as::<_, SupportTicketRow>(sqlx::AssertSqlSafe(format!(
        "{TICKET_SELECT} WHERE s.id = $1"
    )))
    .bind(id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn support_ticket(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<SupportTicketRow>>> {
    require_platform(&user, &db).await?;
    let row = sqlx::query_as::<_, SupportTicketRow>(sqlx::AssertSqlSafe(format!(
        "{TICKET_SELECT} WHERE s.id = $1"
    )))
    .bind(id)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(row)))
}

async fn update_support_ticket(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<SupportTicketPatch>,
) -> ApiResult<Json<ApiResponse<SupportTicketRow>>> {
    require_platform(&user, &db).await?;
    if let Some(status) = &body.status
        && !["open", "in_progress", "waiting", "resolved", "closed"]
            .contains(&status.to_lowercase().as_str())
    {
        return Err(ApiError::Validation("invalid status".into()));
    }
    if let Some(priority) = &body.priority
        && !["low", "normal", "high", "urgent"].contains(&priority.to_lowercase().as_str())
    {
        return Err(ApiError::Validation("invalid priority".into()));
    }
    let affected = sqlx::query(
        r#"UPDATE shared.support_tickets
           SET status = COALESCE($2, status),
               priority = COALESCE($3, priority),
               assignee = COALESCE($4, assignee),
               updated_at = now()
           WHERE id = $1"#,
    )
    .bind(id)
    .bind(body.status.as_deref().map(|s| s.to_lowercase()))
    .bind(body.priority.as_deref().map(|s| s.to_lowercase()))
    .bind(&body.assignee)
    .execute(&db)
    .await
    .map_err(map_db_error)?
    .rows_affected();
    if affected == 0 {
        return Err(ApiError::NotFound);
    }
    platform_audit(
        &db,
        user.user_id(),
        "platform.support.ticket_updated",
        user.tenant_id(),
        serde_json::json!({ "ticket": id, "status": body.status }),
    )
    .await;
    let row = sqlx::query_as::<_, SupportTicketRow>(sqlx::AssertSqlSafe(format!(
        "{TICKET_SELECT} WHERE s.id = $1"
    )))
    .bind(id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}

async fn list_ticket_comments(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<SupportCommentRow>>>> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, SupportCommentRow>(
        r#"SELECT id, ticket_id, author, body, internal, attachment_url, created_at
           FROM shared.support_ticket_comments
           WHERE ticket_id = $1 ORDER BY created_at"#,
    )
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn add_ticket_comment(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<SupportCommentBody>,
) -> ApiResult<(StatusCode, Json<ApiResponse<SupportCommentRow>>)> {
    require_platform(&user, &db).await?;
    let text = non_empty(&body.body, "body")?.to_owned();
    let author = user
        .0
        .roles
        .first()
        .map(|role| format!("platform ({role})"))
        .unwrap_or_else(|| "platform".into());
    let row = sqlx::query_as::<_, SupportCommentRow>(
        r#"INSERT INTO shared.support_ticket_comments (ticket_id, author, body, internal, attachment_url)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id, ticket_id, author, body, internal, attachment_url, created_at"#,
    )
    .bind(id)
    .bind(&author)
    .bind(&text)
    .bind(body.internal)
    .bind(&body.attachment_url)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn list_announcements(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<AnnouncementRow>>>> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, AnnouncementRow>(
        r#"SELECT id, kind, title, body, starts_at, ends_at, created_at
           FROM shared.platform_announcements ORDER BY created_at DESC LIMIT 200"#,
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn create_announcement(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<AnnouncementBody>,
) -> ApiResult<(StatusCode, Json<ApiResponse<AnnouncementRow>>)> {
    require_platform(&user, &db).await?;
    let title = non_empty(&body.title, "title")?.to_owned();
    let kind = body.kind.to_lowercase();
    if kind != "announcement" && kind != "maintenance" {
        return Err(ApiError::Validation(
            "kind must be announcement or maintenance".into(),
        ));
    }
    let row = sqlx::query_as::<_, AnnouncementRow>(
        r#"INSERT INTO shared.platform_announcements (kind, title, body, starts_at, ends_at, created_by)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id, kind, title, body, starts_at, ends_at, created_at"#,
    )
    .bind(&kind)
    .bind(&title)
    .bind(body.body.trim())
    .bind(body.starts_at)
    .bind(body.ends_at)
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    platform_audit(
        &db,
        user.user_id(),
        "platform.announcement.created",
        user.tenant_id(),
        serde_json::json!({ "title": title, "kind": kind }),
    )
    .await;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

#[derive(Serialize, FromRow)]
struct InvoiceRow {
    id: Uuid,
    tenant_id: Uuid,
    organisation: String,
    plan: String,
    amount: String,
    currency: String,
    status: String,
    provider: String,
    reference: Option<String>,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
struct InvoiceBody {
    tenant_id: Uuid,
    plan: String,
    amount: String,
    #[serde(default = "default_currency")]
    currency: String,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    reference: Option<String>,
}

fn default_currency() -> String {
    "INR".into()
}

#[derive(Serialize, FromRow)]
struct ProductModuleRow {
    code: String,
    name: String,
    description: String,
    version: String,
    enabled: bool,
}

#[derive(Serialize, FromRow)]
struct TenantModuleRow {
    tenant_id: Uuid,
    organisation: String,
    module_code: String,
    enabled: bool,
    limits: serde_json::Value,
    updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
struct ModuleAssignmentBody {
    enabled: bool,
    #[serde(default)]
    limits: serde_json::Value,
}

async fn list_invoices(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<InvoiceRow>>>> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, InvoiceRow>(
        r#"SELECT i.id, i.tenant_id, t.name AS organisation, i.plan, i.amount::text,
                  i.currency, i.status, i.provider, i.reference, i.created_at
           FROM shared.subscription_invoices i
           JOIN org.tenants t ON t.id = i.tenant_id
           ORDER BY i.created_at DESC LIMIT 200"#,
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn create_invoice(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<InvoiceBody>,
) -> ApiResult<(StatusCode, Json<ApiResponse<InvoiceRow>>)> {
    require_platform(&user, &db).await?;
    let plan = non_empty(&body.plan, "plan")?.to_owned();
    let status = body
        .status
        .clone()
        .unwrap_or_else(|| "issued".into())
        .to_lowercase();
    if !["draft", "issued", "paid", "failed", "void"].contains(&status.as_str()) {
        return Err(ApiError::Validation("invalid invoice status".into()));
    }
    let amount: rust_decimal::Decimal = body
        .amount
        .trim()
        .parse()
        .map_err(|_| ApiError::Validation("amount must be a number".into()))?;
    if amount < rust_decimal::Decimal::ZERO {
        return Err(ApiError::Validation("amount must not be negative".into()));
    }
    let id: Uuid = sqlx::query_scalar(
        r#"INSERT INTO shared.subscription_invoices
           (tenant_id, plan, amount, currency, status, provider, reference)
           VALUES ($1, $2, $3, $4, $5, 'manual', $6) RETURNING id"#,
    )
    .bind(body.tenant_id)
    .bind(&plan)
    .bind(amount)
    .bind(
        body.currency
            .trim()
            .to_uppercase()
            .chars()
            .take(3)
            .collect::<String>(),
    )
    .bind(&status)
    .bind(&body.reference)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    platform_audit(
        &db,
        user.user_id(),
        "platform.invoice.created",
        body.tenant_id,
        serde_json::json!({ "invoice": id, "plan": plan, "status": status }),
    )
    .await;
    let row = sqlx::query_as::<_, InvoiceRow>(
        r#"SELECT i.id, i.tenant_id, t.name AS organisation, i.plan, i.amount::text,
                  i.currency, i.status, i.provider, i.reference, i.created_at
           FROM shared.subscription_invoices i
           JOIN org.tenants t ON t.id = i.tenant_id
           WHERE i.id = $1"#,
    )
    .bind(id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn invoice(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<InvoiceRow>>> {
    require_platform(&user, &db).await?;
    let row = sqlx::query_as::<_, InvoiceRow>(
        r#"SELECT i.id, i.tenant_id, t.name AS organisation, i.plan, i.amount::text,
                  i.currency, i.status, i.provider, i.reference, i.created_at
           FROM shared.subscription_invoices i
           JOIN org.tenants t ON t.id = i.tenant_id
           WHERE i.id = $1"#,
    )
    .bind(id)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(row)))
}

async fn list_product_modules(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<ProductModuleRow>>>> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, ProductModuleRow>(
        "SELECT code, name, description, version, enabled FROM shared.product_modules ORDER BY code",
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn set_module_enabled(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(code): Path<String>,
    Json(body): Json<ModuleAssignmentBody>,
) -> ApiResult<StatusCode> {
    require_platform(&user, &db).await?;
    let affected = sqlx::query("UPDATE shared.product_modules SET enabled = $2 WHERE code = $1")
        .bind(&code)
        .bind(body.enabled)
        .execute(&db)
        .await
        .map_err(map_db_error)?
        .rows_affected();
    if affected == 0 {
        return Err(ApiError::NotFound);
    }
    platform_audit(
        &db,
        user.user_id(),
        "platform.module.updated",
        user.tenant_id(),
        serde_json::json!({ "code": code, "enabled": body.enabled }),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

async fn list_tenant_module_assignments(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<TenantModuleRow>>>> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, TenantModuleRow>(
        r#"SELECT a.tenant_id, t.name AS organisation, a.module_code, a.enabled, a.limits, a.updated_at
           FROM shared.tenant_module_assignments a
           JOIN org.tenants t ON t.id = a.tenant_id
           ORDER BY t.name, a.module_code LIMIT 500"#,
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn set_tenant_module_assignment(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path((tenant_id, code)): Path<(Uuid, String)>,
    Json(body): Json<ModuleAssignmentBody>,
) -> ApiResult<StatusCode> {
    require_platform(&user, &db).await?;
    sqlx::query(
        r#"INSERT INTO shared.tenant_module_assignments (tenant_id, module_code, enabled, limits)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (tenant_id, module_code) DO UPDATE
           SET enabled = EXCLUDED.enabled, limits = EXCLUDED.limits, updated_at = now()"#,
    )
    .bind(tenant_id)
    .bind(&code)
    .bind(body.enabled)
    .bind(&body.limits)
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    platform_audit(
        &db,
        user.user_id(),
        "platform.module.assigned",
        tenant_id,
        serde_json::json!({ "code": code, "enabled": body.enabled }),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Serialize, FromRow)]
struct SubscriptionRow {
    tenant_id: Uuid,
    organisation: String,
    plan: String,
    status: String,
    limits: serde_json::Value,
    updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
struct SubscriptionBody {
    plan: String,
    status: String,
    #[serde(default)]
    limits: serde_json::Value,
}

async fn list_subscriptions(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<SubscriptionRow>>>> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, SubscriptionRow>(
        r#"SELECT s.tenant_id, t.name AS organisation, s.plan, s.status, s.limits, s.updated_at
           FROM shared.tenant_subscription_plans s
           JOIN org.tenants t ON t.id = s.tenant_id
           ORDER BY t.name"#,
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn upsert_subscription(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<SubscriptionBody>,
) -> ApiResult<Json<ApiResponse<SubscriptionRow>>> {
    require_platform(&user, &db).await?;
    let plan = non_empty(&body.plan, "plan")?.to_owned();
    let status = body.status.to_lowercase();
    if !["active", "trial", "suspended", "expired"].contains(&status.as_str()) {
        return Err(ApiError::Validation(
            "status must be active, trial, suspended or expired".into(),
        ));
    }
    sqlx::query(
        r#"INSERT INTO shared.tenant_subscription_plans (tenant_id, plan, status, limits)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (tenant_id) DO UPDATE
           SET plan = EXCLUDED.plan, status = EXCLUDED.status,
               limits = EXCLUDED.limits, updated_at = now()"#,
    )
    .bind(id)
    .bind(&plan)
    .bind(&status)
    .bind(&body.limits)
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    platform_audit(
        &db,
        user.user_id(),
        "platform.subscription.updated",
        id,
        serde_json::json!({ "plan": plan, "status": status }),
    )
    .await;
    let row = sqlx::query_as::<_, SubscriptionRow>(
        r#"SELECT s.tenant_id, t.name AS organisation, s.plan, s.status, s.limits, s.updated_at
           FROM shared.tenant_subscription_plans s
           JOIN org.tenants t ON t.id = s.tenant_id
           WHERE s.tenant_id = $1"#,
    )
    .bind(id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}

async fn platform_database_servers(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<DatabaseServerRow>>>> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, DatabaseServerRow>(
        r#"SELECT s.tenant_id, t.name AS organisation, s.provider, s.host, s.port,
                  s.status, s.updated_at
           FROM shared.database_servers s
           JOIN org.tenants t ON t.id = s.tenant_id
           ORDER BY s.port"#,
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn platform_audit_logs(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<PlatformAuditRow>>>> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, PlatformAuditRow>(
        r#"SELECT id, actor_id, action, target_type, target_id, metadata, created_at
           FROM shared.platform_audit_logs
           ORDER BY created_at DESC LIMIT 200"#,
    )
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn platform_organization_health(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require_platform(&user, &db).await?;
    let (db_name, db_status): (String, String) =
        sqlx::query_as("SELECT db_name, status FROM shared.tenant_databases WHERE tenant_id = $1")
            .bind(id)
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?
            .ok_or(ApiError::NotFound)?;
    let healthy = match pool_for_tenant(&db, id, 1).await {
        Ok(pool) => {
            let ok = health(&pool).await;
            pool.close().await;
            ok
        }
        Err(e) => {
            tracing::warn!(error = %e, %db_name, "tenant database health check failed");
            false
        }
    };
    Ok(Json(ApiResponse::new(serde_json::json!({
        "database": db_name,
        "status": db_status,
        "healthy": healthy,
    }))))
}

// ------------------------------------------------------------ tenant server operations

#[derive(Serialize, FromRow)]
struct InfrastructureEventRow {
    id: i64,
    event: String,
    detail: serde_json::Value,
    created_at: DateTime<Utc>,
}

#[derive(Deserialize)]
struct DecommissionRequest {
    #[serde(default)]
    purge: bool,
}

#[derive(Deserialize)]
struct RestoreRequest {
    file: String,
}

/// Tenant server registry entry: (db_name, provider, port, server_status).
async fn tenant_server(db: &Db, id: Uuid) -> ApiResult<(String, String, i32, String)> {
    sqlx::query_as(
        "SELECT d.db_name, s.provider, s.port, s.status
         FROM shared.tenant_databases d
         JOIN shared.database_servers s ON s.tenant_id = d.tenant_id
         WHERE d.tenant_id = $1",
    )
    .bind(id)
    .fetch_optional(db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)
}

async fn run_command(program: &str, args: &[&str]) -> Result<String, ApiError> {
    let output = tokio::process::Command::new(program)
        .args(args)
        .output()
        .await
        .map_err(|_| ApiError::Internal)?;
    if !output.status.success() {
        tracing::warn!(
            command = program,
            stderr = %String::from_utf8_lossy(&output.stderr),
            "tenant server command failed"
        );
        return Err(ApiError::Internal);
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

async fn docker(args: &[&str]) -> Result<String, ApiError> {
    let bin = std::env::var("DOCKER_BIN").unwrap_or_else(|_| "docker".into());
    run_command(&bin, args).await
}

fn backup_dir() -> std::path::PathBuf {
    std::path::PathBuf::from(std::env::var("BACKUP_DIR").unwrap_or_else(|_| "backups".into()))
}

async fn platform_organization_usage(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require_platform(&user, &db).await?;
    let (db_name, provider, port, server_status) = tenant_server(&db, id).await?;
    let mut usage = serde_json::json!({
        "database": db_name,
        "provider": provider,
        "port": port,
        "server_status": server_status,
        "healthy": false,
    });
    if let Ok(pool) = pool_for_tenant(&db, id, 1).await {
        let size: i64 = sqlx::query_scalar("SELECT pg_database_size(current_database())")
            .fetch_one(&pool)
            .await
            .unwrap_or(0);
        let connections: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()",
        )
        .fetch_one(&pool)
        .await
        .unwrap_or(0);
        let max_connections: String = sqlx::query_scalar("SHOW max_connections")
            .fetch_one(&pool)
            .await
            .unwrap_or_default();
        let version = schema_version(&pool).await.unwrap_or(0);
        pool.close().await;
        usage["healthy"] = serde_json::json!(true);
        usage["database_size_bytes"] = serde_json::json!(size);
        usage["connections"] = serde_json::json!(connections);
        usage["max_connections"] = serde_json::json!(max_connections);
        usage["schema_version"] = serde_json::json!(version);
        let _ = sqlx::query(
            "INSERT INTO shared.tenant_resource_usage (tenant_id, metric, value)
             VALUES ($1, 'database_size_bytes', $2::numeric)",
        )
        .bind(id)
        .bind(size.to_string())
        .execute(&db)
        .await;
    }
    Ok(Json(ApiResponse::new(usage)))
}

async fn platform_organization_events(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<InfrastructureEventRow>>>> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, InfrastructureEventRow>(
        "SELECT id, event, detail, created_at FROM shared.tenant_infrastructure_events
         WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 50",
    )
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn list_tenant_backups(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<serde_json::Value>>>> {
    require_platform(&user, &db).await?;
    let (db_name, _, _, _) = tenant_server(&db, id).await?;
    let prefix = format!("{db_name}-");
    let mut files = Vec::new();
    if let Ok(mut entries) = tokio::fs::read_dir(backup_dir()).await {
        while let Ok(Some(entry)) = entries.next_entry().await {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with(&prefix) && name.ends_with(".dump") {
                let size = entry.metadata().await.map(|m| m.len()).unwrap_or(0);
                files.push(serde_json::json!({ "file": name, "size": size }));
            }
        }
    }
    Ok(Json(ApiResponse::new(files)))
}

async fn backup_tenant_database(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require_platform(&user, &db).await?;
    let (db_name, provider, _, _) = tenant_server(&db, id).await?;
    let dir = backup_dir();
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|_| ApiError::Internal)?;
    let file = format!("{db_name}-{}.dump", Utc::now().format("%Y%m%dT%H%M%SZ"));
    let host_path = dir.join(&file);
    let host_path = host_path.to_str().ok_or(ApiError::Internal)?;

    if provider == "local_docker" {
        let container = format!("hrms-tenant-{}", db_name.replace('_', "-"));
        let inner = format!("/tmp/{file}");
        docker(&[
            "exec", &container, "pg_dump", "-U", "hrms", "-Fc", "-d", &db_name, "-f", &inner,
        ])
        .await?;
        docker(&["cp", &format!("{container}:{inner}"), host_path]).await?;
        let _ = docker(&["exec", &container, "rm", "-f", &inner]).await;
    } else if let Ok(command_line) = std::env::var("TENANT_DB_BACKUP_COMMAND") {
        let status = tokio::process::Command::new("sh")
            .arg("-c")
            .arg(command_line)
            .env("HRMS_TENANT_ID", id.to_string())
            .env("HRMS_BACKUP_PATH", host_path)
            .status()
            .await
            .map_err(|_| ApiError::Internal)?;
        if !status.success() {
            return Err(ApiError::Internal);
        }
    } else {
        return Err(ApiError::Conflict(
            "no backup mechanism configured for this provider".into(),
        ));
    }

    let size = tokio::fs::metadata(host_path)
        .await
        .map(|m| m.len())
        .unwrap_or(0);
    platform_audit(
        &db,
        user.user_id(),
        "platform.tenant.backup",
        id,
        serde_json::json!({ "file": file }),
    )
    .await;
    Ok(Json(ApiResponse::new(
        serde_json::json!({ "file": file, "size": size }),
    )))
}

async fn restore_tenant_database(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<RestoreRequest>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require_platform(&user, &db).await?;
    let (db_name, provider, _, _) = tenant_server(&db, id).await?;
    let valid = body.file.starts_with(&format!("{db_name}-"))
        && body.file.ends_with(".dump")
        && !body.file.contains(['/', '\\', ':']);
    if !valid {
        return Err(ApiError::Validation("invalid backup file".into()));
    }
    if provider != "local_docker" {
        return Err(ApiError::Conflict(
            "restore requires TENANT_DB_RESTORE_COMMAND for this provider".into(),
        ));
    }
    let host_path = backup_dir().join(&body.file);
    if !host_path.is_file() {
        return Err(ApiError::NotFound);
    }
    let host_path = host_path.to_str().ok_or(ApiError::Internal)?;
    let container = format!("hrms-tenant-{}", db_name.replace('_', "-"));
    let inner = format!("/tmp/restore-{}", body.file);
    docker(&["cp", host_path, &format!("{container}:{inner}")]).await?;
    let result = docker(&[
        "exec",
        &container,
        "pg_restore",
        "-U",
        "hrms",
        "-d",
        &db_name,
        "--clean",
        "--if-exists",
        &inner,
    ])
    .await;
    let _ = docker(&["exec", &container, "rm", "-f", &inner]).await;
    result?;
    platform_audit(
        &db,
        user.user_id(),
        "platform.tenant.restore",
        id,
        serde_json::json!({ "file": body.file }),
    )
    .await;
    Ok(Json(ApiResponse::new(
        serde_json::json!({ "restored": body.file }),
    )))
}

async fn decommission_platform_organization(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<DecommissionRequest>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require_platform(&user, &db).await?;
    let row: Option<(Uuid, String, String)> = sqlx::query_as(
        "SELECT s.id, s.provider, d.db_name
         FROM shared.database_servers s
         JOIN shared.tenant_databases d ON d.tenant_id = s.tenant_id
         WHERE s.tenant_id = $1",
    )
    .bind(id)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let (server_id, provider, db_name) = row.ok_or(ApiError::NotFound)?;

    if provider == "local_docker" {
        let container = format!("hrms-tenant-{}", db_name.replace('_', "-"));
        if body.purge {
            let _ = docker(&["rm", "-f", &container]).await;
            let _ = docker(&["volume", "rm", "-f", &format!("{container}-data")]).await;
        } else {
            let _ = docker(&["stop", &container]).await;
        }
    } else if let Ok(command_line) = std::env::var("TENANT_DB_DEPROVISION_COMMAND") {
        let _ = tokio::process::Command::new("sh")
            .arg("-c")
            .arg(command_line)
            .env("HRMS_TENANT_ID", id.to_string())
            .env("HRMS_SERVER_ID", server_id.to_string())
            .env("HRMS_PURGE", body.purge.to_string())
            .status()
            .await;
    }

    if body.purge {
        sqlx::query("DELETE FROM shared.database_servers WHERE id = $1")
            .bind(server_id)
            .execute(&db)
            .await
            .map_err(map_db_error)?;
        sqlx::query(
            "UPDATE shared.tenant_databases
             SET status='failed', server_id=NULL, db_url=NULL, secret_ref=NULL,
                 last_error='decommissioned', updated_at=now()
             WHERE tenant_id = $1",
        )
        .bind(id)
        .execute(&db)
        .await
        .map_err(map_db_error)?;
    } else {
        sqlx::query(
            "UPDATE shared.database_servers SET status='suspended', updated_at=now() WHERE id = $1",
        )
        .bind(server_id)
        .execute(&db)
        .await
        .map_err(map_db_error)?;
        sqlx::query(
            "UPDATE shared.tenant_databases SET status='suspended', updated_at=now() WHERE tenant_id = $1",
        )
        .bind(id)
        .execute(&db)
        .await
        .map_err(map_db_error)?;
    }
    sqlx::query("UPDATE org.tenants SET status='suspended' WHERE id = $1")
        .bind(id)
        .execute(&db)
        .await
        .map_err(map_db_error)?;
    let _ = sqlx::query(
        "INSERT INTO shared.tenant_infrastructure_events (tenant_id, server_id, event, detail)
         VALUES ($1, $2, $3, $4)",
    )
    .bind(id)
    .bind(server_id)
    .bind(if body.purge {
        "server.decommissioned"
    } else {
        "server.suspended"
    })
    .bind(serde_json::json!({ "purge": body.purge }))
    .execute(&db)
    .await;
    platform_audit(
        &db,
        user.user_id(),
        "platform.tenant.decommission",
        id,
        serde_json::json!({ "purge": body.purge }),
    )
    .await;
    Ok(Json(ApiResponse::new(
        serde_json::json!({ "decommissioned": true, "purged": body.purge }),
    )))
}
