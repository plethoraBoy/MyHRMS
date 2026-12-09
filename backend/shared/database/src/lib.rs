use axum::extract::Request;
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use hrms_security::JwtConfig;

use std::time::Duration;

use hrms_common::ApiError;
use sqlx::types::Json;
use uuid::Uuid;

pub type Db = sqlx::PgPool;

pub fn database_url() -> String {
    std::env::var("DATABASE_URL")
        .unwrap_or_else(|_| "postgres://hrms:change-me-in-local-dev@localhost:5432/hrms".to_owned())
}

pub fn bind_addr(default: &str) -> String {
    std::env::var("BIND_ADDR").unwrap_or_else(|_| default.to_owned())
}

/// Every service calls this on startup so migrations are always applied before traffic.
pub async fn connect_with_migrations() -> Result<Db, sqlx::Error> {
    let db = sqlx::postgres::PgPoolOptions::new()
        .max_connections(10)
        .acquire_timeout(Duration::from_secs(5))
        .connect(&database_url())
        .await?;
    run_migrations(&db).await?;
    Ok(db)
}

/// Applies the versioned migration set to any database (master or tenant).
/// sqlx records applied versions in `_sqlx_migrations`, so re-runs are no-ops.
pub async fn run_migrations(db: &Db) -> Result<(), sqlx::Error> {
    sqlx::migrate!("../../migrations").run(db).await?;
    Ok(())
}

/// Highest applied migration version, for schema compatibility checks.
pub async fn schema_version(db: &Db) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar("SELECT COALESCE(max(version), 0) FROM _sqlx_migrations WHERE success")
        .fetch_one(db)
        .await
}

/// Resolve the database URL for a tenant.
/// Falls back to the default DATABASE_URL when no active per-tenant mapping exists,
/// preserving the current single-database deployment.
pub async fn resolve_tenant_database_url(master: &Db, tenant_id: Uuid) -> Result<String, ApiError> {
    let row: Option<(String, Option<String>)> =
        sqlx::query_as("SELECT status, db_url FROM shared.tenant_databases WHERE tenant_id = $1")
            .bind(tenant_id)
            .fetch_optional(master)
            .await
            .map_err(map_db_error)?;
    match row {
        Some((status, Some(url))) if status == "active" => Ok(url),
        Some((status, _)) if status == "suspended" => Err(ApiError::Forbidden),
        _ => Ok(database_url()),
    }
}

/// Connect to a tenant database URL and apply migrations. Used by provisioning.
pub async fn connect_and_migrate(url: &str) -> Result<Db, sqlx::Error> {
    let db = sqlx::postgres::PgPoolOptions::new()
        .max_connections(5)
        .acquire_timeout(Duration::from_secs(5))
        .connect(url)
        .await?;
    sqlx::migrate!("../../migrations").run(&db).await?;
    Ok(db)
}

/// Physical database name for a tenant: `<slug>_hrms` (e.g. skyview_hrms).
/// Generated server-side only; never accepted from a request.
pub fn tenant_db_name(slug: &str) -> Result<String, ApiError> {
    let mut out = String::new();
    let mut has_identity = false;
    for c in slug.chars() {
        if c.is_ascii_alphanumeric() {
            has_identity = true;
            out.push(c.to_ascii_lowercase());
        } else if c == '-' || c == '_' {
            out.push('_');
        }
    }
    out.push_str("_hrms");
    if !has_identity || out.len() > 63 {
        return Err(ApiError::Validation(
            "invalid tenant slug for database name".into(),
        ));
    }
    Ok(out)
}

/// Provision a physical database for a tenant. Requires DB credentials with CREATE DATABASE privilege.
/// Records every step in shared.provisioning_jobs and the mapping in shared.tenant_databases.
/// Safe to re-run: an existing database is reused and migrations are idempotent.
pub async fn provision_tenant_database(
    master: &Db,
    tenant_id: Uuid,
    slug: &str,
) -> Result<String, ApiError> {
    let db_name = tenant_db_name(slug)?;
    sqlx::query(
        r#"INSERT INTO shared.tenant_databases (tenant_id, db_name, status)
           VALUES ($1, $2, 'provisioning')
           ON CONFLICT (tenant_id) DO UPDATE SET db_name = EXCLUDED.db_name, status = 'provisioning', updated_at = now()"#,
    )
    .bind(tenant_id)
    .bind(&db_name)
    .execute(master)
    .await
    .map_err(map_db_error)?;

    let job: Uuid = sqlx::query_scalar(
        r#"INSERT INTO shared.provisioning_jobs (tenant_id, status, step, attempts)
           VALUES ($1, 'running', 'validating',
                   (SELECT count(*) + 1 FROM shared.provisioning_jobs WHERE tenant_id = $1))
           RETURNING id"#,
    )
    .bind(tenant_id)
    .fetch_one(master)
    .await
    .map_err(map_db_error)?;

    let outcome = provision_steps(master, tenant_id, &db_name, job).await;
    match &outcome {
        Ok(_) => job_finish(master, job, "succeeded", "active", None).await,
        Err(message) => job_finish(master, job, "failed", "failed", Some(message)).await,
    }
    outcome.map_err(|message| {
        tracing::error!(%tenant_id, error = %message, "tenant provisioning failed");
        ApiError::Internal
    })
}

async fn provision_steps(
    master: &Db,
    tenant_id: Uuid,
    db_name: &str,
    job: Uuid,
) -> Result<String, String> {
    job_step(master, job, "creating_database").await;
    let admin_url = std::env::var("DATABASE_ADMIN_URL").unwrap_or_else(|_| database_url());
    let admin = sqlx::postgres::PgPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(Duration::from_secs(5))
        .connect(&admin_url)
        .await
        .map_err(|e| {
            mark_failed(master, tenant_id, &e.to_string());
            e.to_string()
        })?;

    // CREATE DATABASE cannot run inside a transaction; the identifier is validated.
    let create_sql = format!("CREATE DATABASE \"{}\"", db_name.replace('"', ""));
    if let Err(e) = sqlx::query(sqlx::AssertSqlSafe(create_sql))
        .execute(&admin)
        .await
    {
        let already_exists =
            matches!(&e, sqlx::Error::Database(db) if db.code().as_deref() == Some("42P04"));
        if !already_exists {
            mark_failed(master, tenant_id, &e.to_string());
            return Err(e.to_string());
        }
    }
    admin.close().await;

    job_step(master, job, "applying_migrations").await;
    let tenant_url = replace_db_name(&admin_url, db_name);
    let tenant_db = connect_and_migrate(&tenant_url).await.map_err(|e| {
        mark_failed(master, tenant_id, &e.to_string());
        e.to_string()
    })?;

    job_step(master, job, "verifying").await;
    // Seed the organisation identity so tenant tables' foreign keys hold.
    let (name, slug): (String, String) =
        sqlx::query_as("SELECT name, slug FROM org.tenants WHERE id = $1")
            .bind(tenant_id)
            .fetch_one(master)
            .await
            .map_err(|e| e.to_string())?;
    let seeded = sqlx::query(
        "INSERT INTO org.tenants (id, name, slug) VALUES ($1, $2, $3)
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, slug = EXCLUDED.slug",
    )
    .bind(tenant_id)
    .bind(name)
    .bind(slug)
    .execute(&tenant_db)
    .await;
    let version = schema_version(&tenant_db).await.unwrap_or(0);
    tenant_db.close().await;
    seeded.map_err(|e| {
        mark_failed(master, tenant_id, &e.to_string());
        e.to_string()
    })?;
    if version == 0 {
        mark_failed(master, tenant_id, "tenant schema is empty");
        return Err("tenant schema is empty".into());
    }

    sqlx::query(
        "UPDATE shared.tenant_databases SET status='active', db_url=$2, last_error=NULL, updated_at=now()
         WHERE tenant_id=$1",
    )
    .bind(tenant_id)
    .bind(&tenant_url)
    .execute(master)
    .await
    .map_err(|e| e.to_string())?;
    Ok(tenant_url)
}

async fn job_step(master: &Db, job: Uuid, step: &str) {
    let _ = sqlx::query(
        "UPDATE shared.provisioning_jobs SET step = $2, updated_at = now() WHERE id = $1",
    )
    .bind(job)
    .bind(step)
    .execute(master)
    .await;
}

async fn job_finish(master: &Db, job: Uuid, status: &str, step: &str, error: Option<&str>) {
    let _ = sqlx::query(
        "UPDATE shared.provisioning_jobs
         SET status = $2, step = $3, error = $4, updated_at = now(), finished_at = now()
         WHERE id = $1",
    )
    .bind(job)
    .bind(status)
    .bind(step)
    .bind(error)
    .execute(master)
    .await;
}

fn mark_failed(master: &Db, tenant_id: Uuid, error: &str) {
    let error = error.to_owned();
    let pool = master.clone();
    tokio::spawn(async move {
        let _ = sqlx::query(
            "UPDATE shared.tenant_databases
             SET status='failed', last_error=$2, updated_at=now() WHERE tenant_id=$1",
        )
        .bind(tenant_id)
        .bind(&error)
        .execute(&pool)
        .await;
    });
}

/// Applies pending migrations to one active tenant database and records the run.
pub async fn migrate_tenant_database(master: &Db, tenant_id: Uuid) -> Result<i64, ApiError> {
    let db_name: String = sqlx::query_scalar(
        "SELECT db_name FROM shared.tenant_databases WHERE tenant_id = $1 AND status = 'active'",
    )
    .bind(tenant_id)
    .fetch_optional(master)
    .await
    .map_err(map_db_error)?
    .ok_or_else(|| ApiError::Conflict("tenant database is not active".into()))?;

    let run: Uuid = sqlx::query_scalar(
        "INSERT INTO shared.tenant_migration_runs (tenant_id, status) VALUES ($1, 'running') RETURNING id",
    )
    .bind(tenant_id)
    .fetch_one(master)
    .await
    .map_err(map_db_error)?;

    let options = master.connect_options().as_ref().clone().database(&db_name);
    let pool = match sqlx::postgres::PgPoolOptions::new()
        .max_connections(2)
        .acquire_timeout(Duration::from_secs(5))
        .connect_with(options)
        .await
    {
        Ok(pool) => pool,
        Err(e) => {
            let message = e.to_string();
            let _ = sqlx::query(
                "UPDATE shared.tenant_migration_runs SET status='failed', error=$2, finished_at=now() WHERE id=$1",
            )
            .bind(run)
            .bind(&message)
            .execute(master)
            .await;
            return Err(ApiError::Internal);
        }
    };
    let from = schema_version(&pool).await.unwrap_or(0);
    let result = run_migrations(&pool).await;
    let to = schema_version(&pool).await.unwrap_or(from);
    pool.close().await;

    match result {
        Ok(()) => {
            sqlx::query(
                "UPDATE shared.tenant_migration_runs
                 SET status='succeeded', from_version=$2, to_version=$3, finished_at=now() WHERE id=$1",
            )
            .bind(run)
            .bind(from)
            .bind(to)
            .execute(master)
            .await
            .map_err(map_db_error)?;
            Ok(to)
        }
        Err(e) => {
            let _ = sqlx::query(
                "UPDATE shared.tenant_migration_runs
                 SET status='failed', from_version=$2, error=$3, finished_at=now() WHERE id=$1",
            )
            .bind(run)
            .bind(from)
            .bind(e.to_string())
            .execute(master)
            .await;
            Err(ApiError::Internal)
        }
    }
}

/// Resolves one tenant's pool without caching (used by the pool manager and by
/// login, which runs before any token exists). Same rules: active mapping =>
/// tenant database, no mapping => master, suspended/failed => explicit error.
pub async fn pool_for_tenant(
    master: &Db,
    tenant_id: Uuid,
    max_connections: u32,
) -> Result<Db, ApiError> {
    let row: Option<(String, Option<String>, String)> = sqlx::query_as(
        "SELECT status, db_url, db_name FROM shared.tenant_databases WHERE tenant_id = $1",
    )
    .bind(tenant_id)
    .fetch_optional(master)
    .await
    .map_err(map_db_error)?;

    let options = match row {
        Some((status, Some(url), _)) if status == "active" => url
            .parse::<sqlx::postgres::PgConnectOptions>()
            .map_err(|e| {
                tracing::error!(error = %e, %tenant_id, "invalid tenant database url");
                ApiError::Internal
            })?,
        // Credentials stay in the environment: reuse the master connection
        // options and only switch the database name.
        Some((status, None, db_name)) if status == "active" => {
            master.connect_options().as_ref().clone().database(&db_name)
        }
        Some((status, _, _)) if status == "suspended" => return Err(ApiError::Forbidden),
        Some((status, _, _)) if status == "provisioning" || status == "pending" => {
            return Err(ApiError::Conflict("tenant database is provisioning".into()));
        }
        Some((status, _, _)) if status == "failed" => {
            return Err(ApiError::Conflict(
                "tenant database provisioning failed".into(),
            ));
        }
        Some((status, _, _)) => {
            return Err(ApiError::Conflict(format!(
                "tenant database unavailable: {status}"
            )));
        }
        None => {
            // Legacy single-database mode: no mapping row means use the
            // service's own master pool.
            tracing::warn!(%tenant_id, "no tenant database mapping; using master database (legacy mode)");
            return Ok(master.clone());
        }
    };

    sqlx::postgres::PgPoolOptions::new()
        .max_connections(max_connections)
        .acquire_timeout(Duration::from_secs(5))
        .connect_with(options)
        .await
        .map_err(|e| {
            tracing::error!(error = %e, %tenant_id, "tenant db connect failed");
            ApiError::Internal
        })
}

fn replace_db_name(url: &str, db_name: &str) -> String {
    if let Some((base, _)) = url.rsplit_once('/') {
        format!("{}/{}", base, db_name)
    } else {
        url.to_string()
    }
}

/// Transactional outbox: call with the *same* executor used by the business write.
pub async fn enqueue_event<'e, E>(
    executor: E,
    tenant_id: Uuid,
    aggregate_type: &str,
    aggregate_id: Uuid,
    event_type: &str,
    payload: serde_json::Value,
) -> Result<(), sqlx::Error>
where
    E: sqlx::Executor<'e, Database = sqlx::Postgres>,
{
    sqlx::query(
        r#"INSERT INTO shared.outbox_events
           (tenant_id, aggregate_type, aggregate_id, event_type, payload)
           VALUES ($1, $2, $3, $4, $5)"#,
    )
    .bind(tenant_id)
    .bind(aggregate_type)
    .bind(aggregate_id)
    .bind(event_type)
    .bind(Json(payload))
    .execute(executor)
    .await?;
    Ok(())
}

/// Preserve PostgreSQL constraint failures as stable API errors; never leak SQL text.
pub fn map_db_error(e: sqlx::Error) -> ApiError {
    match &e {
        sqlx::Error::Database(db) if db.code().as_deref() == Some("23505") => {
            ApiError::Conflict("a record with these unique values already exists".into())
        }
        sqlx::Error::Database(db) if db.code().as_deref() == Some("23503") => {
            ApiError::Validation("referenced record does not exist".into())
        }
        _ => {
            tracing::error!(error = %e, "database error");
            ApiError::Internal
        }
    }
}

pub async fn health(db: &Db) -> bool {
    sqlx::query_scalar::<_, i32>("SELECT 1")
        .fetch_one(db)
        .await
        .is_ok()
}

use std::collections::HashMap;
use tokio::sync::RwLock;

/// How long a cached tenant pool is trusted before the registry is re-checked.
/// Bounds how long a suspended tenant keeps working with an existing session.
const MAPPING_TTL: Duration = Duration::from_secs(30);

struct CachedPool {
    pool: Db,
    checked_at: std::time::Instant,
}

#[derive(Clone)]
pub struct TenantPools {
    master: Db,
    pools: std::sync::Arc<RwLock<HashMap<Uuid, CachedPool>>>,
    max_connections: u32,
}

impl TenantPools {
    pub fn new(master: Db, max_connections: u32) -> Self {
        Self {
            master,
            pools: std::sync::Arc::new(RwLock::new(HashMap::new())),
            max_connections,
        }
    }

    pub fn master(&self) -> &Db {
        &self.master
    }

    /// Returns a pool for the tenant's physical database.
    /// - active mapping => tenant DB pool
    /// - no mapping => master/default DB (legacy single-db mode, preserves existing deploys)
    /// - suspended/failed/provisioning mapping => explicit error (no silent fallback)
    ///
    /// Cached pools are re-validated against the registry every `MAPPING_TTL`,
    /// so suspending a tenant takes effect for open sessions too.
    pub async fn pool_for(&self, tenant_id: Uuid) -> Result<Db, ApiError> {
        let cached = {
            let guard = self.pools.read().await;
            guard
                .get(&tenant_id)
                .filter(|entry| entry.checked_at.elapsed() < MAPPING_TTL)
                .map(|entry| entry.pool.clone())
        };
        if let Some(pool) = cached {
            return Ok(pool);
        }
        let pool = match pool_for_tenant(&self.master, tenant_id, self.max_connections).await {
            Ok(pool) => pool,
            Err(error) => {
                // Drop a stale pool so a later recovery reconnects cleanly.
                self.evict(tenant_id).await;
                return Err(error);
            }
        };
        let mut guard = self.pools.write().await;
        let entry = guard.entry(tenant_id).or_insert(CachedPool {
            pool,
            checked_at: std::time::Instant::now(),
        });
        entry.checked_at = std::time::Instant::now();
        Ok(entry.pool.clone())
    }

    /// Drop a cached pool (used after mapping change/suspension).
    pub async fn evict(&self, tenant_id: Uuid) {
        if let Some(entry) = self.pools.write().await.remove(&tenant_id) {
            entry.pool.close().await;
        }
    }
}

/// Axum middleware that swaps the request's `Db` extension for the authenticated
/// tenant's database pool. Add it as the innermost layer (before the service's
/// Extension layers) and provide `TenantPools` as a request Extension. Without
/// `TenantPools` (unit tests) it is a pass-through. Requests without a bearer
/// token (login, health, internal calls) keep the master database.
pub async fn tenant_db_middleware(mut request: Request, next: Next) -> Response {
    let Some(pools) = request.extensions().get::<TenantPools>().cloned() else {
        return next.run(request).await;
    };
    let claims = request.extensions().get::<JwtConfig>().and_then(|cfg| {
        let header = request
            .headers()
            .get(axum::http::header::AUTHORIZATION)?
            .to_str()
            .ok()?;
        let token = header.strip_prefix("Bearer ")?;
        hrms_security::verify(cfg, token).ok()
    });

    if let Some(claims) = claims {
        match pools.pool_for(claims.tid).await {
            Ok(pool) => {
                request.extensions_mut().insert(pool);
            }
            Err(error) => return error.into_response(),
        }
    }
    next.run(request).await
}
