use super::*;

#[derive(Serialize, FromRow)]
pub(super) struct ProvisioningJobRow {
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
pub(super) struct TenantDatabaseRow {
    tenant_id: Uuid,
    db_name: String,
    status: String,
    last_error: Option<String>,
    updated_at: DateTime<Utc>,
}

#[derive(Serialize, FromRow)]
pub(super) struct MigrationRunRow {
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

pub(super) const JOB_SELECT: &str = r#"
    SELECT j.id, j.tenant_id, t.name AS organisation, j.status, j.step, j.attempts,
           j.error, j.created_at, j.updated_at, j.finished_at
    FROM shared.provisioning_jobs j
    JOIN org.tenants t ON t.id = j.tenant_id
"#;

#[derive(Debug, Deserialize)]
pub(super) struct JobsQuery {
    #[serde(default)]
    pub tenant_id: Option<Uuid>,
    #[serde(default)]
    pub status: Option<String>,
}

pub(super) async fn provisioning_jobs(
    user: AuthUser,
    Extension(db): Extension<Db>,
    axum::extract::Query(query): axum::extract::Query<JobsQuery>,
) -> ApiResult<Json<ApiResponse<Vec<ProvisioningJobRow>>>> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, ProvisioningJobRow>(sqlx::AssertSqlSafe(format!(
        "{JOB_SELECT} WHERE ($1::uuid IS NULL OR j.tenant_id = $1) AND ($2::text IS NULL OR j.status = $2) \
         ORDER BY j.created_at DESC LIMIT 200"
    )))
    .bind(query.tenant_id)
    .bind(&query.status)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

/// Cancel a queued provisioning job. Jobs run synchronously in-request, so in
/// practice only pending/created rows can be cancelled; running ones finish or
/// fail on their own and report that here instead of pretending to stop.
pub(super) async fn cancel_provisioning_job(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    require_platform(&user, &db).await?;
    let updated = sqlx::query(
        "UPDATE shared.provisioning_jobs SET status = 'cancelled', step = 'cancelled', finished_at = now() \
         WHERE id = $1 AND status IN ('pending', 'queued', 'created')",
    )
    .bind(id)
    .execute(&db)
    .await
    .map_err(map_db_error)?
    .rows_affected();
    if updated == 0 {
        return Err(ApiError::Conflict(
            "only queued jobs can be cancelled; this job already ran or is running".into(),
        ));
    }
    platform_audit(
        &db,
        user.user_id(),
        "platform.provisioning.cancelled",
        id,
        serde_json::json!({}),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

/// All tenant backups across tenants (files in BACKUP_DIR named by database).
pub(super) async fn platform_backups(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<serde_json::Value>>>> {
    require_platform(&user, &db).await?;
    let tenants: Vec<(Uuid, String, String, Option<String>)> = sqlx::query_as(
        r#"SELECT t.id, t.name, t.slug, d.db_name
           FROM org.tenants t
           LEFT JOIN shared.tenant_databases d ON d.tenant_id = t.id
           WHERE t.slug <> $1"#,
    )
    .bind(std::env::var("PLATFORM_TENANT_SLUG").unwrap_or_else(|_| "platform".into()))
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let mut out: Vec<serde_json::Value> = Vec::new();
    if let Ok(entries) = tokio::fs::read_dir(backup_dir()).await {
        let mut stream = entries;
        while let Ok(Some(entry)) = stream.next_entry().await {
            let name = entry.file_name().to_string_lossy().into_owned();
            if !name.ends_with(".dump") {
                continue;
            }
            let (tenant_id, tenant_name, tenant_slug) = tenants
                .iter()
                .find(|(_, _, _, db_name)| {
                    db_name
                        .as_deref()
                        .is_some_and(|d| name.starts_with(&format!("{d}-")))
                })
                .map(|(id, n, s, _)| (*id, n.clone(), s.clone()))
                .unwrap_or_default();
            let meta = entry.metadata().await.ok();
            out.push(serde_json::json!({
                "file": name,
                "tenant_id": tenant_id,
                "tenant_name": tenant_name,
                "tenant_slug": tenant_slug,
                "size": meta.as_ref().map(|m| m.len()).unwrap_or(0),
                "created_at": meta.and_then(|m| m.modified().ok()).map(|t| chrono::DateTime::<chrono::Utc>::from(t).to_rfc3339()),
            }));
        }
    }
    out.sort_by(|a, b| b["created_at"].as_str().cmp(&a["created_at"].as_str()));
    Ok(Json(ApiResponse::new(out)))
}

/// Per-tenant usage aggregate: database size + live connections per tenant DB.
pub(super) async fn platform_usage(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<serde_json::Value>>>> {
    require_platform(&user, &db).await?;
    let tenants: Vec<(Uuid, String, String)> =
        sqlx::query_as("SELECT id, name, slug FROM org.tenants WHERE slug <> $1 ORDER BY name")
            .bind(std::env::var("PLATFORM_TENANT_SLUG").unwrap_or_else(|_| "platform".into()))
            .fetch_all(&db)
            .await
            .map_err(map_db_error)?;
    let mut out = Vec::new();
    for (tenant_id, name, slug) in &tenants {
        let pool = match hrms_database::pool_for_tenant(&db, *tenant_id, 2).await {
            Ok(pool) => pool,
            Err(_) => {
                out.push(serde_json::json!({ "tenant_slug": slug, "tenant_name": name, "reachable": false }));
                continue;
            }
        };
        let size: Option<i64> = sqlx::query_scalar("SELECT pg_database_size(current_database())")
            .fetch_optional(&pool)
            .await
            .unwrap_or_default();
        let connections: Option<i64> = sqlx::query_scalar(
            "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()",
        )
        .fetch_optional(&pool)
        .await
        .unwrap_or_default();
        out.push(serde_json::json!({
            "tenant_slug": slug,
            "tenant_name": name,
            "reachable": size.is_some(),
            "database_size_bytes": size,
            "connections": connections,
        }));
    }
    Ok(Json(ApiResponse::new(out)))
}

/// Secret configuration status by name only — values are never returned.
pub(super) async fn platform_secrets_status(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<serde_json::Value>>>> {
    require_platform(&user, &db).await?;
    let check = |name: &str, purpose: &str| {
        let present = std::env::var(name)
            .map(|v| !v.trim().is_empty())
            .unwrap_or(false);
        serde_json::json!({ "name": name, "purpose": purpose, "configured": present })
    };
    Ok(Json(ApiResponse::new(vec![
        check("JWT_SECRET", "Token signing key (auth service)"),
        check(
            "INTERNAL_SERVICE_TOKEN",
            "Service-to-service authentication",
        ),
        check("HRMS_SECRET_KEY", "Tenant credential encryption at rest"),
        check("DATABASE_URL", "Master database connection"),
        check("REDIS_URL", "Rate limiting / cache"),
        check("TENANT_DB_BACKUP_COMMAND", "External-provider backups"),
        check("TENANT_DB_RESTORE_COMMAND", "External-provider restores"),
        check(
            "TENANT_DB_PROVISION_COMMAND",
            "External-provider provisioning",
        ),
    ])))
}

pub(super) async fn provisioning_job(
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

pub(super) async fn retry_provisioning_job(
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
    // Same completion as the provision endpoint: a tenant recovered through
    // job-retry must still have its default plan (a missing subscription row
    // silently disables plan gating in the entitlement engine).
    let _ = sqlx::query(
        "INSERT INTO shared.tenant_subscription_plans (tenant_id, plan, status, limits)
         VALUES ($1, 'standard', 'active', '{}') ON CONFLICT (tenant_id) DO NOTHING",
    )
    .bind(tenant_id)
    .execute(&db)
    .await;
    let _ = sqlx::query(
        "UPDATE org.tenants SET lifecycle_state = CASE WHEN lifecycle_state IN ('registered','provisioning','provisioned') THEN 'active' ELSE lifecycle_state END, provisioned_at = COALESCE(provisioned_at, now()) WHERE id = $1",
    )
    .bind(tenant_id)
    .execute(&db)
    .await;
    let row = sqlx::query_as::<_, ProvisioningJobRow>(sqlx::AssertSqlSafe(format!(
        "{JOB_SELECT} WHERE j.tenant_id = $1 ORDER BY j.created_at DESC LIMIT 1"
    )))
    .bind(tenant_id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}

pub(super) async fn tenant_database(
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

pub(super) async fn verify_tenant_database(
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

pub(super) async fn migrate_one_tenant(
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

pub(super) async fn migrate_all_tenants(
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

pub(super) async fn list_migration_runs(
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
pub(super) struct DatabaseServerRow {
    tenant_id: Uuid,
    organisation: String,
    provider: String,
    host: String,
    port: i32,
    status: String,
    updated_at: DateTime<Utc>,
}

#[derive(Serialize, FromRow)]
pub(super) struct PlatformAuditRow {
    id: i64,
    actor_id: Option<Uuid>,
    action: String,
    target_type: String,
    target_id: Option<Uuid>,
    metadata: serde_json::Value,
    created_at: DateTime<Utc>,
}

pub(super) async fn platform_database_servers(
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

#[derive(Debug, Deserialize)]
pub(super) struct PlatformAuditQuery {
    #[serde(default)]
    actor_id: Option<Uuid>,
    #[serde(default)]
    action: Option<String>,
    #[serde(default)]
    target_id: Option<Uuid>,
    #[serde(default)]
    from: Option<DateTime<Utc>>,
    #[serde(default)]
    to: Option<DateTime<Utc>>,
    #[serde(default)]
    page: Option<i64>,
    #[serde(default)]
    per_page: Option<i64>,
}

#[derive(Debug, Deserialize)]
pub(super) struct RegisterServerBody {
    tenant_id: Uuid,
    host: String,
    port: i32,
    #[serde(default)]
    provider: Option<String>,
    #[serde(default)]
    region: Option<String>,
}

/// Register an externally provisioned tenant database (the operator created
/// it outside MyHRMS). The row starts 'provisioning' like a managed server;
/// connectivity is proven by the verify-database endpoint, never assumed.
pub(super) async fn register_database_server(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<RegisterServerBody>,
) -> ApiResult<(StatusCode, Json<ApiResponse<DatabaseServerRow>>)> {
    require_platform(&user, &db).await?;
    let host = non_empty(&body.host, "host")?.to_owned();
    if !(1..=65535).contains(&body.port) {
        return Err(ApiError::Validation("port must be 1-65535".into()));
    }
    let provider = body.provider.clone().unwrap_or_else(|| "external".into());
    sqlx::query(
        r#"INSERT INTO shared.database_servers (tenant_id, provider, region, host, port, status)
           VALUES ($1,$2,$3,$4,$5,'provisioning')
           ON CONFLICT (tenant_id) DO UPDATE SET provider = EXCLUDED.provider,
               region = EXCLUDED.region, host = EXCLUDED.host, port = EXCLUDED.port,
               updated_at = now()"#,
    )
    .bind(body.tenant_id)
    .bind(&provider)
    .bind(&body.region)
    .bind(&host)
    .bind(body.port)
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    platform_audit(
        &db,
        user.user_id(),
        "platform.database_server.registered",
        body.tenant_id,
        serde_json::json!({ "host": host, "port": body.port, "provider": provider }),
    )
    .await;
    let row = sqlx::query_as::<_, DatabaseServerRow>(
        r#"SELECT s.tenant_id, t.name AS organisation, s.provider, s.host, s.port, s.status, s.updated_at
           FROM shared.database_servers s JOIN org.tenants t ON t.id = s.tenant_id
           WHERE s.tenant_id = $1"#,
    )
    .bind(body.tenant_id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

#[derive(Debug, Deserialize)]
pub(super) struct ServerStatusBody {
    status: String,
}

/// Activate or suspend a registered server row (metadata only; the database
/// itself is never touched here).
pub(super) async fn set_database_server_status(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(tenant_id): Path<Uuid>,
    Json(body): Json<ServerStatusBody>,
) -> ApiResult<StatusCode> {
    require_platform(&user, &db).await?;
    if !matches!(body.status.as_str(), "active" | "suspended") {
        return Err(ApiError::Validation(
            "status must be active or suspended".into(),
        ));
    }
    let updated = sqlx::query(
        "UPDATE shared.database_servers SET status = $2, updated_at = now() WHERE tenant_id = $1",
    )
    .bind(tenant_id)
    .bind(&body.status)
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
        "platform.database_server.status",
        tenant_id,
        serde_json::json!({ "status": body.status }),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

pub(super) async fn platform_audit_logs(
    user: AuthUser,
    Extension(db): Extension<Db>,
    axum::extract::Query(query): axum::extract::Query<PlatformAuditQuery>,
) -> ApiResult<Json<ApiResponse<Vec<PlatformAuditRow>>>> {
    require_platform(&user, &db).await?;
    let per_page = query.per_page.unwrap_or(50).clamp(1, 200);
    let page = query.page.unwrap_or(1).max(1);
    let rows = sqlx::query_as::<_, PlatformAuditRow>(
        r#"SELECT id, actor_id, action, target_type, target_id, metadata, created_at
           FROM shared.platform_audit_logs
           WHERE ($1::uuid IS NULL OR actor_id = $1)
             AND ($2::text IS NULL OR action ILIKE '%' || $2 || '%')
             AND ($3::uuid IS NULL OR target_id = $3)
             AND ($4::timestamptz IS NULL OR created_at >= $4)
             AND ($5::timestamptz IS NULL OR created_at <= $5)
           ORDER BY created_at DESC LIMIT $6 OFFSET $7"#,
    )
    .bind(query.actor_id)
    .bind(&query.action)
    .bind(query.target_id)
    .bind(query.from)
    .bind(query.to)
    .bind(per_page)
    .bind((page - 1) * per_page)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

/// CSV export of the filtered platform audit history.
pub(super) async fn platform_audit_logs_export(
    user: AuthUser,
    Extension(db): Extension<Db>,
    axum::extract::Query(query): axum::extract::Query<PlatformAuditQuery>,
) -> ApiResult<impl axum::response::IntoResponse> {
    require_platform(&user, &db).await?;
    let rows = sqlx::query_as::<_, PlatformAuditRow>(
        r#"SELECT id, actor_id, action, target_type, target_id, metadata, created_at
           FROM shared.platform_audit_logs
           WHERE ($1::uuid IS NULL OR actor_id = $1)
             AND ($2::text IS NULL OR action ILIKE '%' || $2 || '%')
             AND ($3::uuid IS NULL OR target_id = $3)
             AND ($4::timestamptz IS NULL OR created_at >= $4)
             AND ($5::timestamptz IS NULL OR created_at <= $5)
           ORDER BY created_at DESC LIMIT 5000"#,
    )
    .bind(query.actor_id)
    .bind(&query.action)
    .bind(query.target_id)
    .bind(query.from)
    .bind(query.to)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let mut csv = String::from("id,actor_id,action,target_type,target_id,created_at,metadata\n");
    for row in &rows {
        csv.push_str(&format!(
            "{},{},{},{},{},{},\"{}\"\n",
            row.id,
            row.actor_id.map(|a| a.to_string()).unwrap_or_default(),
            row.action,
            row.target_type,
            row.target_id.map(|t| t.to_string()).unwrap_or_default(),
            row.created_at.to_rfc3339(),
            row.metadata.to_string().replace('"', "'"),
        ));
    }
    Ok((
        [(axum::http::header::CONTENT_TYPE, "text/csv; charset=utf-8")],
        csv,
    ))
}

pub(super) async fn platform_organization_health(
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

#[derive(Serialize, FromRow)]
pub(super) struct InfrastructureEventRow {
    id: i64,
    event: String,
    detail: serde_json::Value,
    created_at: DateTime<Utc>,
}

#[derive(Deserialize)]
pub(super) struct DecommissionRequest {
    #[serde(default)]
    purge: bool,
}

#[derive(Deserialize)]
pub(super) struct RestoreRequest {
    file: String,
}

pub(super) async fn tenant_server(db: &Db, id: Uuid) -> ApiResult<(String, String, i32, String)> {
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

pub(super) async fn run_command(program: &str, args: &[&str]) -> Result<String, ApiError> {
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

pub(super) async fn docker(args: &[&str]) -> Result<String, ApiError> {
    let bin = std::env::var("DOCKER_BIN").unwrap_or_else(|_| "docker".into());
    run_command(&bin, args).await
}

pub(super) fn backup_dir() -> std::path::PathBuf {
    std::path::PathBuf::from(std::env::var("BACKUP_DIR").unwrap_or_else(|_| "backups".into()))
}

pub(super) async fn platform_organization_usage(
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

pub(super) async fn platform_organization_events(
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

pub(super) async fn list_tenant_backups(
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

pub(super) async fn backup_tenant_database(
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
    // Retention: keep the newest TENANT_DB_BACKUP_RETENTION (default 14)
    // backups for this database; older files are deleted, never the newest.
    let keep: usize = std::env::var("TENANT_DB_BACKUP_RETENTION")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(14);
    if keep > 0
        && let Ok(entries) = tokio::fs::read_dir(backup_dir()).await
    {
        let prefix = format!("{db_name}-");
        let mut files: Vec<std::path::PathBuf> = Vec::new();
        let mut stream = entries;
        while let Ok(Some(entry)) = stream.next_entry().await {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with(&prefix) && name.ends_with(".dump") {
                files.push(entry.path());
            }
        }
        files.sort();
        if files.len() > keep {
            for old in &files[..files.len() - keep] {
                let _ = tokio::fs::remove_file(old).await;
            }
        }
    }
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

pub(super) async fn restore_tenant_database(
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
    let host_path = backup_dir().join(&body.file);
    if !host_path.is_file() {
        return Err(ApiError::NotFound);
    }
    let host_path = host_path.to_str().ok_or(ApiError::Internal)?;
    if provider == "local_docker" {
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
    } else if let Ok(command_line) = std::env::var("TENANT_DB_RESTORE_COMMAND") {
        // Operator-supplied restore for external providers (same contract as
        // TENANT_DB_BACKUP_COMMAND): env carries tenant, backup path and db.
        let status = tokio::process::Command::new("sh")
            .arg("-c")
            .arg(command_line)
            .env("HRMS_TENANT_ID", id.to_string())
            .env("HRMS_BACKUP_PATH", host_path)
            .env("HRMS_DB_NAME", &db_name)
            .status()
            .await
            .map_err(|_| ApiError::Internal)?;
        if !status.success() {
            return Err(ApiError::Internal);
        }
    } else {
        return Err(ApiError::Conflict(
            "no restore mechanism configured for this provider".into(),
        ));
    }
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

pub(super) async fn decommission_platform_organization(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<DecommissionRequest>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require_platform(&user, &db).await?;
    let platform_slug = std::env::var("PLATFORM_TENANT_SLUG").unwrap_or_else(|_| "platform".into());
    let slug: Option<String> = sqlx::query_scalar("SELECT slug FROM org.tenants WHERE id = $1")
        .bind(id)
        .fetch_optional(&db)
        .await
        .map_err(map_db_error)?;
    let slug = slug.ok_or(ApiError::NotFound)?;
    if slug == platform_slug || slug == "default" {
        return Err(ApiError::Validation(
            "the platform/default tenant cannot be decommissioned".into(),
        ));
    }
    // A tenant whose provisioning failed before its server row was created
    // has no database_servers row; decommissioning must still work for it.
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
    let (server_id, provider, db_name) = row.unwrap_or_else(|| {
        (
            Uuid::nil(),
            String::new(),
            String::new(),
        )
    });
    // On the shared server the registry row is linked to another tenant, so
    // the join above misses this tenant; fall back to its own registry row.
    let db_name = if db_name.is_empty() {
        sqlx::query_scalar("SELECT db_name FROM shared.tenant_databases WHERE tenant_id = $1")
            .bind(id)
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?
            .unwrap_or_default()
    } else {
        db_name
    };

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

    // The shared server row serves every tenant: decommissioning one tenant
    // must never mark the shared server itself decommissioned/suspended.
    let dedicated_server = provider != "shared_postgres" && server_id != Uuid::nil();
    if body.purge {
        if provider != "local_docker" && !db_name.is_empty() {
            // db_name is server-generated (slug-derived charset) in the registry.
            let _ = sqlx::query(sqlx::AssertSqlSafe(format!(
                "DROP DATABASE IF EXISTS \"{db_name}\" WITH (FORCE)"
            )))
            .execute(&db)
            .await;
        }
        if dedicated_server {
            // Keep the server row as the audit trail of what existed; mark it
            // decommissioned instead of erasing the record.
            sqlx::query("UPDATE shared.database_servers SET status='decommissioned', updated_at=now() WHERE id = $1")
                .bind(server_id)
                .execute(&db)
                .await
                .map_err(map_db_error)?;
        }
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
        if dedicated_server {
            sqlx::query(
                "UPDATE shared.database_servers SET status='suspended', updated_at=now() WHERE id = $1",
            )
            .bind(server_id)
            .execute(&db)
            .await
            .map_err(map_db_error)?;
        }
        sqlx::query(
            "UPDATE shared.tenant_databases SET status='suspended', updated_at=now() WHERE tenant_id = $1",
        )
        .bind(id)
        .execute(&db)
        .await
        .map_err(map_db_error)?;
    }
    sqlx::query(
        "UPDATE org.tenants SET status='suspended',
            lifecycle_state = CASE WHEN $2 THEN 'decommissioned' ELSE 'suspended' END
         WHERE id = $1",
    )
    .bind(id)
    .bind(body.purge)
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    // A decommissioned tenant must not keep live sessions or billing.
    if body.purge {
        let _ = sqlx::query(
            "UPDATE shared.tenant_subscription_plans SET status='cancelled', cancel_at_period_end=true WHERE tenant_id = $1",
        )
        .bind(id)
        .execute(&db)
        .await;
    }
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
