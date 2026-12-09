use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, PageRequest, non_empty};
use hrms_database::{Db, health, map_db_error, migrate_tenant_database, provision_tenant_database};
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

/// Platform administration is reserved for the platform role; it is never
/// implied by a tenant HR role.
fn require_platform(user: &AuthUser) -> ApiResult<()> {
    if user.has_role("super_admin") {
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
        .route("/readyz", get(readyz))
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
        .layer(Extension(db))
        .layer(Extension(jwt))
        .layer(Extension(InternalToken(internal_token)))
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
           d.db_name, d.status AS db_status, d.last_error, t.created_at
    FROM org.tenants t
    LEFT JOIN shared.tenant_databases d ON d.tenant_id = t.id
"#;

async fn list_platform_organizations(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<PlatformOrganization>>>> {
    require_platform(&user)?;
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
    require_platform(&user)?;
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
    require_platform(&user)?;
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
    require_platform(&user)?;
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
    require_platform(&user)?;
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
    require_platform(&user)?;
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
    require_platform(&user)?;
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
    require_platform(&user)?;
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
    require_platform(&user)?;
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
    require_platform(&user)?;
    let (db_name, db_status): (String, String) =
        sqlx::query_as("SELECT db_name, status FROM shared.tenant_databases WHERE tenant_id = $1")
            .bind(id)
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?
            .ok_or(ApiError::NotFound)?;
    let options = db.connect_options().as_ref().clone().database(&db_name);
    let healthy = match sqlx::postgres::PgPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(std::time::Duration::from_secs(3))
        .connect_with(options)
        .await
    {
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
    require_platform(&user)?;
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
    require_platform(&user)?;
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
    require_platform(&user)?;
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

async fn platform_organization_health(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require_platform(&user)?;
    let (db_name, db_status): (String, String) =
        sqlx::query_as("SELECT db_name, status FROM shared.tenant_databases WHERE tenant_id = $1")
            .bind(id)
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?
            .ok_or(ApiError::NotFound)?;
    let options = db.connect_options().as_ref().clone().database(&db_name);
    let healthy = match sqlx::postgres::PgPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(std::time::Duration::from_secs(3))
        .connect_with(options)
        .await
    {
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
