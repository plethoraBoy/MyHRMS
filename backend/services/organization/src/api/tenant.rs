use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, PageRequest, non_empty};
use hrms_database::{Db, TenantCache, map_db_error};
use hrms_security::{AuthUser, require};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use super::*;

#[derive(Debug, Deserialize)]
pub(super) struct CompanyRequest {
    name: String,
    country_code: String,
    timezone: Option<String>,
    locale: Option<String>,
    currency: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct DepartmentRequest {
    company_id: Uuid,
    name: String,
    code: String,
    parent_id: Option<Uuid>,
}

#[derive(Debug, Deserialize)]
pub(super) struct CompanyQuery {
    #[serde(flatten)]
    page: PageRequest,
}

#[derive(Debug, Deserialize)]
pub(super) struct DepartmentQuery {
    company_id: Option<Uuid>,
    #[serde(flatten)]
    page: PageRequest,
}

#[derive(Debug, Deserialize)]
pub(super) struct InternalTenant {
    tenant_id: Uuid,
}

#[derive(Serialize, FromRow)]
pub(super) struct Company {
    id: Uuid,
    name: String,
    country_code: String,
    timezone: String,
    locale: String,
    currency: String,
    created_at: DateTime<Utc>,
}

#[derive(Serialize, Deserialize, FromRow)]
pub(super) struct Department {
    id: Uuid,
    company_id: Uuid,
    parent_id: Option<Uuid>,
    name: String,
    code: String,
    effective_from: chrono::NaiveDate,
    created_at: DateTime<Utc>,
}

pub(super) async fn create_company(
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
    let timezone = body.timezone.unwrap_or_else(|| "UTC".into());
    if timezone.is_empty()
        || timezone.len() > 64
        || !timezone
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '/' | '+' | '-'))
    {
        return Err(ApiError::Validation(
            "timezone must be an IANA name like Asia/Kolkata".into(),
        ));
    }
    let locale = body.locale.unwrap_or_else(|| "en".into());
    if locale.is_empty() || locale.len() > 16 {
        return Err(ApiError::Validation("locale is invalid".into()));
    }
    let currency = body.currency.unwrap_or_else(|| "INR".into()).to_uppercase();
    if currency.len() != 3 || !currency.bytes().all(|b| b.is_ascii_alphabetic()) {
        return Err(ApiError::Validation(
            "currency must be a 3-letter code".into(),
        ));
    }
    let row = sqlx::query_as::<_, Company>(
        r#"INSERT INTO org.companies (tenant_id, name, country_code, timezone, locale, currency)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id, name, country_code, timezone, locale, currency, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(name)
    .bind(country)
    .bind(timezone)
    .bind(locale)
    .bind(currency)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_companies(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(query): Query<CompanyQuery>,
) -> ApiResult<Json<ApiResponse<Vec<Company>>>> {
    require(&user, "employee.view")?;
    let (_, per_page) = query.page.validated()?;
    let rows = sqlx::query_as::<_, Company>(
        r#"SELECT id, name, country_code, timezone, locale, currency, created_at FROM org.companies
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

#[derive(Debug, Deserialize)]
pub(super) struct UpdateCompanyRequest {
    name: Option<String>,
    country_code: Option<String>,
    timezone: Option<String>,
    locale: Option<String>,
    currency: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct NestedDepartmentRequest {
    name: String,
    code: String,
    parent_id: Option<Uuid>,
}

pub(super) async fn get_company(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Company>>> {
    require(&user, "employee.view")?;
    let row = sqlx::query_as::<_, Company>(
        r#"SELECT id, name, country_code, timezone, locale, currency, created_at FROM org.companies
           WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(row)))
}

pub(super) async fn update_company(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<UpdateCompanyRequest>,
) -> ApiResult<Json<ApiResponse<Company>>> {
    require(&user, "organization.manage")?;
    let name = match &body.name {
        Some(v) => Some(non_empty(v, "name")?),
        None => None,
    };
    let country = match &body.country_code {
        Some(v) => {
            let c = v.trim().to_uppercase();
            if c.len() != 2 || !c.bytes().all(|b| b.is_ascii_alphabetic()) {
                return Err(ApiError::Validation(
                    "country_code must be two letters".into(),
                ));
            }
            Some(c)
        }
        None => None,
    };
    if let Some(tz) = &body.timezone
        && (tz.is_empty()
            || tz.len() > 64
            || !tz
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '/' | '+' | '-')))
    {
        return Err(ApiError::Validation(
            "timezone must be an IANA name like Asia/Kolkata".into(),
        ));
    }
    if let Some(locale) = &body.locale
        && (locale.is_empty() || locale.len() > 16)
    {
        return Err(ApiError::Validation("locale is invalid".into()));
    }
    let currency = match &body.currency {
        Some(v) => {
            let c = v.to_uppercase();
            if c.len() != 3 || !c.bytes().all(|b| b.is_ascii_alphabetic()) {
                return Err(ApiError::Validation(
                    "currency must be a 3-letter code".into(),
                ));
            }
            Some(c)
        }
        None => None,
    };
    if name.is_none()
        && country.is_none()
        && body.timezone.is_none()
        && body.locale.is_none()
        && currency.is_none()
    {
        return Err(ApiError::Validation("nothing to update".into()));
    }
    let row = sqlx::query_as::<_, Company>(
        r#"UPDATE org.companies
           SET name = COALESCE($3, name),
               country_code = COALESCE($4, country_code),
               timezone = COALESCE($5, timezone),
               locale = COALESCE($6, locale),
               currency = COALESCE($7, currency)
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, name, country_code, timezone, locale, currency, created_at"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(name)
    .bind(country)
    .bind(body.timezone.clone())
    .bind(body.locale.clone())
    .bind(currency)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(row)))
}

pub(super) async fn list_departments_for_company(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<Department>>>> {
    require(&user, "employee.view")?;
    let _ = get_company(user.clone(), Extension(db.clone()), Path(id)).await?;
    let rows = sqlx::query_as::<_, Department>(
        r#"SELECT id, company_id, parent_id, name, code, effective_from, created_at
           FROM org.departments
           WHERE tenant_id = $1 AND company_id = $2
           ORDER BY name"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn create_department_for_company(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(cache): Extension<TenantCache>,
    Path(id): Path<Uuid>,
    Json(body): Json<NestedDepartmentRequest>,
) -> ApiResult<(StatusCode, Json<ApiResponse<Department>>)> {
    create_department_inner(
        &user,
        &db,
        &cache,
        id,
        &body.name,
        &body.code,
        body.parent_id,
    )
    .await
}

pub(super) async fn create_department(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(cache): Extension<TenantCache>,
    Json(body): Json<DepartmentRequest>,
) -> ApiResult<(StatusCode, Json<ApiResponse<Department>>)> {
    create_department_inner(
        &user,
        &db,
        &cache,
        body.company_id,
        &body.name,
        &body.code,
        body.parent_id,
    )
    .await
}

async fn create_department_inner(
    user: &AuthUser,
    db: &Db,
    cache: &TenantCache,
    company_id: Uuid,
    raw_name: &str,
    raw_code: &str,
    parent_id: Option<Uuid>,
) -> ApiResult<(StatusCode, Json<ApiResponse<Department>>)> {
    require(user, "organization.manage")?;
    let name = non_empty(raw_name, "name")?;
    let code = non_empty(raw_code, "code")?.to_uppercase();
    let tenant = user.tenant_id();
    let company_exists: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM org.companies WHERE id = $1 AND tenant_id = $2")
            .bind(company_id)
            .bind(tenant)
            .fetch_optional(db)
            .await
            .map_err(map_db_error)?;
    if company_exists.is_none() {
        return Err(ApiError::NotFound);
    }
    if let Some(parent) = parent_id {
        let valid: Option<Uuid> = sqlx::query_scalar(
            "SELECT id FROM org.departments WHERE id = $1 AND tenant_id = $2 AND company_id = $3",
        )
        .bind(parent)
        .bind(tenant)
        .bind(company_id)
        .fetch_optional(db)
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
    .bind(company_id)
    .bind(parent_id)
    .bind(name)
    .bind(code)
    .fetch_one(db)
    .await
    .map_err(map_db_error)?;
    cache
        .delete(&TenantCache::key(tenant, "departments:all"))
        .await;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_departments(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(cache): Extension<TenantCache>,
    Query(query): Query<DepartmentQuery>,
) -> ApiResult<Json<ApiResponse<Vec<Department>>>> {
    require(&user, "employee.view")?;
    let (_, per_page) = query.page.validated()?;
    // The full tenant department list changes rarely: serve it from the
    // tenant-namespaced Redis cache (30 min TTL, invalidated on create)
    // and filter/paginate in memory. Any cache failure falls back to SQL.
    let cache_key = TenantCache::key(user.tenant_id(), "departments:all");
    let all: Vec<Department> = match cache.get(&cache_key).await {
        Some(rows) => rows,
        None => {
            let rows = sqlx::query_as::<_, Department>(
                r#"SELECT id, company_id, parent_id, name, code, effective_from, created_at
                   FROM org.departments
                   WHERE tenant_id = $1
                   ORDER BY name"#,
            )
            .bind(user.tenant_id())
            .fetch_all(&db)
            .await
            .map_err(map_db_error)?;
            cache.set(&cache_key, &rows, 1800).await;
            rows
        }
    };
    let rows: Vec<Department> = all
        .into_iter()
        .filter(|d| query.company_id.is_none_or(|c| d.company_id == c))
        .skip(usize::try_from(query.page.offset()).unwrap_or(0))
        .take(usize::try_from(per_page).unwrap_or(0))
        .collect();
    Ok(Json(ApiResponse::new(rows)))
}

/// Plan limits for a tenant, read by sibling services to enforce quotas
/// (e.g. max_employees on employee creation). Master DB only.
pub(super) async fn internal_tenant_limits(
    _auth: InternalAuth,
    Extension(db): Extension<Db>,
    axum::extract::Query(tenant): axum::extract::Query<InternalTenant>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    let row: Option<(String, String, serde_json::Value)> = sqlx::query_as(
        "SELECT plan, status, limits FROM shared.tenant_subscription_plans WHERE tenant_id = $1",
    )
    .bind(tenant.tenant_id)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let (plan, status, limits) =
        row.unwrap_or_else(|| ("standard".into(), "active".into(), serde_json::json!({})));
    Ok(Json(ApiResponse::new(serde_json::json!({
        "tenant_id": tenant.tenant_id, "plan": plan, "status": status, "limits": limits,
    }))))
}

/// Gateway edge context for one tenant (Item 7). Returns the tenant's
/// lifecycle status, plan, the EFFECTIVE entitled module codes (computed by
/// the same entitlement engine the downstream services use, so the gateway
/// cannot drift from handler-level enforcement), the plan-derived rate budget,
/// region and subdomain. Internal network + `x-internal-token` only.
pub(super) async fn internal_tenant_context(
    _auth: InternalAuth,
    Extension(db): Extension<Db>,
    Path(tenant_id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    let tenant: Option<(Uuid, String, String, String, Option<String>)> = sqlx::query_as(
        "SELECT id, slug, status, lifecycle_state, region FROM org.tenants WHERE id = $1",
    )
    .bind(tenant_id)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let Some((id, slug, status, lifecycle_state, region)) = tenant else {
        return Err(ApiError::NotFound);
    };

    let plan: String = sqlx::query_scalar(
        "SELECT plan FROM shared.tenant_subscription_plans WHERE tenant_id = $1",
    )
    .bind(id)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .unwrap_or_else(|| "standard".to_string());

    // Effective module set: global product state, dependencies, explicit
    // assignments, plan modules and the legacy no-plan default all live in the
    // shared evaluator. Iterating the catalogue keeps this endpoint a thin
    // projection of that single source of truth; results are cached there.
    let codes: Vec<String> =
        sqlx::query_scalar("SELECT code FROM shared.product_modules WHERE enabled ORDER BY code")
            .fetch_all(&db)
            .await
            .map_err(map_db_error)?;
    let mut modules = Vec::with_capacity(codes.len());
    for code in codes {
        if hrms_database::evaluate_module_entitlement(&db, id, &code).await? {
            modules.push(code);
        }
    }

    let effective_status = if status == "suspended" || lifecycle_state == "suspended" {
        "suspended"
    } else if lifecycle_state == "decommissioned" {
        "decommissioned"
    } else {
        "active"
    };
    let platform_slug =
        std::env::var("PLATFORM_TENANT_SLUG").unwrap_or_else(|_| "platform".to_string());

    Ok(Json(ApiResponse::new(serde_json::json!({
        "tenant_id": id,
        "subdomain": slug,
        "status": effective_status,
        "lifecycle_state": lifecycle_state,
        "plan": plan,
        "modules": modules,
        "rate_limit_profile": plan,
        "rate_limit_per_minute": plan_rate_limit(&plan),
        "region": region,
        "platform": slug == platform_slug,
    }))))
}

/// Per-tenant request budget by plan tier (brief: Starter 1k, Enterprise 10k).
/// Unknown/custom plans get the standard budget rather than unlimited.
fn plan_rate_limit(plan: &str) -> i64 {
    match plan.trim().to_ascii_lowercase().as_str() {
        "starter" => 1_000,
        "standard" => 2_000,
        "pro" | "professional" => 5_000,
        "enterprise" | "scale" => 10_000,
        _ => 2_000,
    }
}

pub(super) async fn internal_company(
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
