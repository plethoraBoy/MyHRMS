use super::*;

#[derive(Serialize, FromRow)]
pub(super) struct PlatformOrganization {
    id: Uuid,
    name: String,
    slug: String,
    status: String,
    lifecycle_state: String,
    region: Option<String>,
    timezone: String,
    locale: String,
    currency: String,
    billing_contact_email: Option<String>,
    plan: Option<String>,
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
pub(super) struct OrganizationListQuery {
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub plan: Option<String>,
    #[serde(default)]
    pub db_status: Option<String>,
    #[serde(default)]
    pub search: Option<String>,
    #[serde(default)]
    pub page: Option<i64>,
    #[serde(default)]
    pub per_page: Option<i64>,
}

#[derive(Debug, Deserialize)]
pub(super) struct OrganizationUpdateRequest {
    pub name: Option<String>,
    pub billing_contact_email: Option<String>,
    pub region: Option<String>,
    pub timezone: Option<String>,
    pub locale: Option<String>,
    pub currency: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct CreateOrganizationRequest {
    name: String,
    slug: String,
    admin_email: String,
    admin_full_name: String,
    admin_password: String,
    /// Subscription plan code; defaults to "standard".
    #[serde(default)]
    plan: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct OrganizationStatusRequest {
    status: String,
}

pub(super) const PLATFORM_ORGANIZATION_SELECT: &str = r#"
    SELECT t.id, t.name, t.slug, t.status, t.lifecycle_state,
           t.region, t.timezone, t.locale, t.currency, t.billing_contact_email,
           sp.plan,
           d.db_name, d.status AS db_status, d.last_error,
           s.provider AS server_provider, s.host AS server_host,
           s.port AS server_port, s.status AS server_status,
           t.created_at
    FROM org.tenants t
    LEFT JOIN shared.tenant_databases d ON d.tenant_id = t.id
    LEFT JOIN shared.database_servers s ON s.tenant_id = t.id
    LEFT JOIN shared.tenant_subscription_plans sp ON sp.tenant_id = t.id
"#;

pub(super) async fn list_platform_organizations(
    user: AuthUser,
    Extension(db): Extension<Db>,
    axum::extract::Query(query): axum::extract::Query<OrganizationListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<PlatformOrganization>>>> {
    require_platform(&user, &db).await?;
    let per_page = query.per_page.unwrap_or(200).clamp(1, 500);
    let page = query.page.unwrap_or(1).max(1);
    let search = query
        .search
        .as_ref()
        .map(|s| format!("%{}%", s.to_lowercase()));
    // The platform workspace is the SaaS owner, not a customer tenant: it is
    // never listed as an organisation to manage.
    let platform_slug = std::env::var("PLATFORM_TENANT_SLUG").unwrap_or_else(|_| "platform".into());
    let total: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM org.tenants t
           LEFT JOIN shared.tenant_databases d ON d.tenant_id = t.id
           LEFT JOIN shared.tenant_subscription_plans sp ON sp.tenant_id = t.id
           WHERE ($1::text IS NULL OR t.status = $1)
             AND ($2::text IS NULL OR sp.plan = $2)
             AND ($3::text IS NULL OR d.status = $3)
             AND ($4::text IS NULL OR lower(t.name) LIKE $4 OR lower(t.slug) LIKE $4)
             AND t.slug <> $5"#,
    )
    .bind(&query.status)
    .bind(&query.plan)
    .bind(&query.db_status)
    .bind(&search)
    .bind(&platform_slug)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    let rows = sqlx::query_as::<_, PlatformOrganization>(sqlx::AssertSqlSafe(format!(
        "{PLATFORM_ORGANIZATION_SELECT}
         WHERE ($1::text IS NULL OR t.status = $1)
           AND ($2::text IS NULL OR sp.plan = $2)
           AND ($3::text IS NULL OR d.status = $3)
           AND ($4::text IS NULL OR lower(t.name) LIKE $4 OR lower(t.slug) LIKE $4)
           AND t.slug <> $7
         ORDER BY t.created_at DESC LIMIT $5 OFFSET $6"
    )))
    .bind(&query.status)
    .bind(&query.plan)
    .bind(&query.db_status)
    .bind(&search)
    .bind(per_page)
    .bind((page - 1) * per_page)
    .bind(&platform_slug)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse {
        data: rows,
        meta: Some(serde_json::json!({ "total": total, "page": page, "per_page": per_page })),
    }))
}

/// Edit tenant profile/configuration. The slug, status and lifecycle are not
/// editable here (status has its own guarded endpoint).
pub(super) async fn update_platform_organization(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<OrganizationUpdateRequest>,
) -> ApiResult<Json<ApiResponse<PlatformOrganization>>> {
    require_platform(&user, &db).await?;
    if let Some(email) = &body.billing_contact_email
        && !email.is_empty()
        && !email.contains('@')
    {
        return Err(ApiError::Validation(
            "billing_contact_email must be a valid email".into(),
        ));
    }
    if let Some(currency) = &body.currency {
        let c = currency.trim().to_uppercase();
        if c.len() != 3 || !c.bytes().all(|b| b.is_ascii_alphabetic()) {
            return Err(ApiError::Validation(
                "currency must be a 3-letter code".into(),
            ));
        }
    }
    let updated = sqlx::query(
        r#"UPDATE org.tenants SET
              name = COALESCE($2, name),
              billing_contact_email = COALESCE($3, billing_contact_email),
              region = COALESCE($4, region),
              timezone = COALESCE($5, timezone),
              locale = COALESCE($6, locale),
              currency = COALESCE($7, currency)
           WHERE id = $1"#,
    )
    .bind(id)
    .bind(
        body.name
            .as_deref()
            .map(str::trim)
            .filter(|v| !v.is_empty()),
    )
    .bind(
        body.billing_contact_email
            .as_deref()
            .map(str::trim)
            .filter(|v| !v.is_empty()),
    )
    .bind(
        body.region
            .as_deref()
            .map(str::trim)
            .filter(|v| !v.is_empty()),
    )
    .bind(
        body.timezone
            .as_deref()
            .map(str::trim)
            .filter(|v| !v.is_empty()),
    )
    .bind(
        body.locale
            .as_deref()
            .map(str::trim)
            .filter(|v| !v.is_empty()),
    )
    .bind(
        body.currency
            .as_deref()
            .map(|v| v.trim().to_uppercase())
            .filter(|v| !v.is_empty()),
    )
    .execute(&db)
    .await
    .map_err(map_db_error)?
    .rows_affected();
    if updated == 0 {
        return Err(ApiError::NotFound);
    }
    platform_audit(
        &db,
        user.user_id(),
        "platform.organisation.updated",
        id,
        serde_json::json!({ "name": body.name }),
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

pub(super) async fn platform_organization(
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

pub(super) async fn create_platform_organization(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateOrganizationRequest>,
) -> ApiResult<(StatusCode, Json<ApiResponse<PlatformOrganization>>)> {
    require_platform(&user, &db).await?;
    let name = non_empty(&body.name, "name")?.to_owned();
    let slug = validate_slug(&body.slug)?;
    ensure_provisionable(&slug)?;
    let platform_slug = std::env::var("PLATFORM_TENANT_SLUG").unwrap_or_else(|_| "platform".into());
    if slug == platform_slug {
        return Err(ApiError::Validation(
            "that slug is reserved for the platform tenant".into(),
        ));
    }
    let email = non_empty(&body.admin_email, "admin_email")?.to_lowercase();
    let admin_name = non_empty(&body.admin_full_name, "admin_full_name")?.to_owned();
    if !email.contains('@') || body.admin_password.len() < 12 {
        return Err(ApiError::Validation(
            "valid admin email and 12+ character password required".into(),
        ));
    }
    let plan = body
        .plan
        .as_deref()
        .map(str::trim)
        .filter(|plan| !plan.is_empty())
        .unwrap_or("standard")
        .to_lowercase();
    let plan_ok: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM shared.subscription_plans WHERE code = $1 AND status <> 'archived')",
    )
    .bind(&plan)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    if !plan_ok {
        return Err(ApiError::Validation(format!(
            "unknown or archived subscription plan '{plan}'"
        )));
    }

    let tenant_id: Uuid =
        sqlx::query_scalar("INSERT INTO org.tenants (name, slug, lifecycle_state) VALUES ($1, $2, 'registered') RETURNING id")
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

    let _ = sqlx::query("UPDATE org.tenants SET lifecycle_state = 'provisioning' WHERE id = $1")
        .bind(tenant_id)
        .execute(&db)
        .await;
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

    // The operator picks the plan at creation (standard by default); it can
    // still be changed later from Billing & Subscriptions.
    let _ = sqlx::query(
        "INSERT INTO shared.tenant_subscription_plans (tenant_id, plan, status, limits)
         VALUES ($1, $2, 'active', '{}') ON CONFLICT (tenant_id) DO NOTHING",
    )
    .bind(tenant_id)
    .bind(&plan)
    .execute(&db)
    .await;
    // Provisioning + initial admin succeeded: the tenant may go active.
    let _ = sqlx::query(
        "UPDATE org.tenants SET lifecycle_state = 'active', provisioned_at = now() WHERE id = $1",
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

pub(super) async fn create_tenant_admin(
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

#[derive(Debug, Deserialize)]
pub(super) struct ProvisionRetryAdmin {
    admin_email: Option<String>,
    admin_full_name: Option<String>,
    admin_password: Option<String>,
}

pub(super) async fn provision_platform_organization(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    body: Option<Json<ProvisionRetryAdmin>>,
) -> ApiResult<Json<ApiResponse<PlatformOrganization>>> {
    require_platform(&user, &db).await?;
    let slug: String = sqlx::query_scalar("SELECT slug FROM org.tenants WHERE id = $1")
        .bind(id)
        .fetch_optional(&db)
        .await
        .map_err(map_db_error)?
        .ok_or(ApiError::NotFound)?;
    ensure_provisionable(&slug)?;
    let tenant_url = provision_tenant_database(&db, id, &slug).await?;
    // A first attempt that failed during provisioning never reached the
    // subscription-plan insert in the create flow; without a plan row the
    // entitlement middleware would 403 every module endpoint. Ensure it here.
    let _ = sqlx::query(
        "INSERT INTO shared.tenant_subscription_plans (tenant_id, plan, status, limits) \
         VALUES ($1, 'standard', 'active', '{}') ON CONFLICT (tenant_id) DO NOTHING",
    )
    .bind(id)
    .execute(&db)
    .await;
    // Resumable retry: if the first attempt died before the initial admin was
    // created, the operator can supply the admin details again. Re-creating
    // an existing admin email is a no-op (unique-violation conflict = exists).
    if let Some(Json(admin)) = body
        && let (Some(email), Some(password)) = (admin.admin_email, admin.admin_password)
    {
        let full_name = admin
            .admin_full_name
            .unwrap_or_else(|| "Tenant Admin".into());
        match create_tenant_admin(&tenant_url, id, &email, &full_name, &password).await {
            Ok(()) => {}
            Err(ApiError::Conflict(_)) => {
                tracing::info!(tenant_id = %id, "initial admin already exists; retry is idempotent");
            }
            Err(e) => return Err(e),
        }
    }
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

pub(super) async fn set_platform_organization_status(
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
    // Lifecycle follows the org status so the two never drift apart.
    let updated = sqlx::query(
        "UPDATE org.tenants SET status = $2,
            lifecycle_state = CASE WHEN $2 = 'suspended' THEN 'suspended'
                                   WHEN lifecycle_state = 'suspended' THEN 'active'
                                   ELSE lifecycle_state END
         WHERE id = $1",
    )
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
