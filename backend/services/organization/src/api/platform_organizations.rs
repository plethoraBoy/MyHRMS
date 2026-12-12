use super::*;

#[derive(Serialize, FromRow)]
pub(super) struct PlatformOrganization {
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
pub(super) struct CreateOrganizationRequest {
    name: String,
    slug: String,
    admin_email: String,
    admin_full_name: String,
    admin_password: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct OrganizationStatusRequest {
    status: String,
}

pub(super) const PLATFORM_ORGANIZATION_SELECT: &str = r#"
    SELECT t.id, t.name, t.slug, t.status,
           d.db_name, d.status AS db_status, d.last_error,
           s.provider AS server_provider, s.host AS server_host,
           s.port AS server_port, s.status AS server_status,
           t.created_at
    FROM org.tenants t
    LEFT JOIN shared.tenant_databases d ON d.tenant_id = t.id
    LEFT JOIN shared.database_servers s ON s.tenant_id = t.id
"#;

pub(super) async fn list_platform_organizations(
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
