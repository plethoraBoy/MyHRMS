use axum::extract::Request;
use axum::http::Method;
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use hrms_security::JwtConfig;

use std::time::Duration;

use hrms_common::ApiError;
use sqlx::types::Json;
use uuid::Uuid;

pub type Db = sqlx::PgPool;

tokio::task_local! {
    /// Tenant id bound to the current request by [`tenant_db_middleware`].
    /// Pool hooks read it to set `app.tenant_id` on every connection handed
    /// out while the request runs (RLS defense-in-depth pilot, migration 0080).
    static TENANT_CONTEXT: Uuid;
}

/// Runs `future` with `tenant_id` visible to the database pool hooks.
///
/// Request handling enters this through [`tenant_db_middleware`]; background
/// workers that process one tenant database (e.g. the outbox relay) MUST also
/// wrap their per-tenant work in this scope, otherwise the pooled connections
/// carry an empty `app.tenant_id` and fail-closed RLS policies hide every row.
pub async fn with_tenant_context<F: std::future::Future>(tenant_id: Uuid, future: F) -> F::Output {
    TENANT_CONTEXT.scope(tenant_id, future).await
}

/// The request's tenant when called inside [`with_tenant_context`].
fn current_tenant_context() -> Option<Uuid> {
    TENANT_CONTEXT.try_with(|tenant_id| *tenant_id).ok()
}

/// Applies `app.tenant_id` to one pooled connection.
///
/// Session-scoped (`is_local = false`) on purpose: a request borrows several
/// pooled connections and owns no transaction a `SET LOCAL` could live in.
/// Every acquire overwrites the value, and outside a request it is cleared, so
/// a connection can never carry a previous request's tenant into the next one.
/// The RLS pilot policies stay permissive while the value is empty.
async fn apply_tenant_guc(conn: &mut sqlx::PgConnection) -> Result<(), sqlx::Error> {
    let tenant = current_tenant_context()
        .map(|tenant_id| tenant_id.to_string())
        .unwrap_or_default();
    sqlx::query("SELECT set_config('app.tenant_id', $1, false)")
        .bind(tenant)
        .execute(&mut *conn)
        .await?;
    Ok(())
}

pub mod cache;
pub use cache::TenantCache;
mod provisioning;
pub use provisioning::{
    encrypt_secret, provider_kind, remove_local_server_container, resolve_secret,
    verify_tenant_database,
};

pub fn database_url() -> String {
    let configured = std::env::var("DATABASE_URL").ok();
    if std::env::var("APP_ENV").ok().as_deref() == Some("production") {
        // Fail closed rather than silently targeting a placeholder local DB
        // with a publicly known password (mirrors the JWT_SECRET guard).
        return match &configured {
            Some(url) if !url.contains("change-me") => url.clone(),
            _ => panic!(
                "DATABASE_URL must be set to a non-placeholder value when APP_ENV=production"
            ),
        };
    }
    configured
        .unwrap_or_else(|| "postgres://hrms:change-me-in-local-dev@localhost:5432/hrms".to_owned())
}

pub fn bind_addr(default: &str) -> String {
    std::env::var("BIND_ADDR").unwrap_or_else(|_| default.to_owned())
}

/// Every service calls this on startup so migrations are always applied before traffic.
pub async fn connect_with_migrations() -> Result<Db, sqlx::Error> {
    let db = sqlx::postgres::PgPoolOptions::new()
        .max_connections(10)
        .acquire_timeout(Duration::from_secs(5))
        // RLS pilot: every connection carries the request's tenant, or no
        // tenant outside a request. `after_connect` covers fresh connections,
        // `before_acquire` covers reused ones.
        .after_connect(|conn, _meta| Box::pin(async move { apply_tenant_guc(conn).await }))
        .before_acquire(|conn, _meta| {
            Box::pin(async move {
                apply_tenant_guc(conn).await?;
                Ok(true)
            })
        })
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

/// Physical database name for a tenant: `<slug>_tenant_hrms` (e.g.
/// skyview_tenant_hrms). Generated server-side only; never accepted from a
/// request.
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
    out.push_str("_tenant_hrms");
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
        Err(message) => {
            provisioning::cleanup_server(master, tenant_id).await;
            job_finish(master, job, "failed", "failed", Some(message)).await
        }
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
    job_step(master, job, "provisioning_server").await;
    let slug: String = sqlx::query_scalar("SELECT slug FROM org.tenants WHERE id = $1")
        .bind(tenant_id)
        .fetch_one(master)
        .await
        .map_err(|e| e.to_string())?;
    let (server_id, tenant_url) =
        provisioning::provision_server(master, tenant_id, &slug, db_name).await?;

    job_step(master, job, "applying_migrations").await;
    let tenant_db = connect_and_migrate(&tenant_url)
        .await
        .map_err(|e| e.to_string())?;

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
    if let Err(error) = seeded {
        tenant_db.close().await;
        return Err(error.to_string());
    }
    provisioning::verify_tenant_database(&tenant_db, tenant_id)
        .await
        .map_err(|e| format!("tenant verification failed: {e:?}"))?;
    tenant_db.close().await;

    let secret_ref = encrypt_secret(master, &tenant_url)
        .await
        .map_err(|e| format!("cannot store tenant credentials: {e:?}"))?;
    let username = tenant_url
        .parse::<sqlx::postgres::PgConnectOptions>()
        .map(|options| options.get_username().to_string())
        .map_err(|_| "invalid tenant connection url".to_string())?;

    sqlx::query(
        "UPDATE shared.tenant_databases
         SET status='active', db_url=NULL, username=$2, secret_ref=$3, server_id=$4,
             last_error=NULL, updated_at=now()
         WHERE tenant_id=$1",
    )
    .bind(tenant_id)
    .bind(&username)
    .bind(&secret_ref)
    .bind(server_id)
    .execute(master)
    .await
    .map_err(|e| e.to_string())?;
    sqlx::query("UPDATE shared.database_servers SET status='active', updated_at=now() WHERE id=$1")
        .bind(server_id)
        .execute(master)
        .await
        .map_err(|e| e.to_string())?;
    let _ = sqlx::query(
        "INSERT INTO shared.tenant_infrastructure_events (tenant_id, server_id, event)
         VALUES ($1, $2, 'server.active')",
    )
    .bind(tenant_id)
    .bind(server_id)
    .execute(master)
    .await;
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

/// Applies pending migrations to one active tenant database and records the run.
pub async fn migrate_tenant_database(master: &Db, tenant_id: Uuid) -> Result<i64, ApiError> {
    let run: Uuid = sqlx::query_scalar(
        "INSERT INTO shared.tenant_migration_runs (tenant_id, status) VALUES ($1, 'running') RETURNING id",
    )
    .bind(tenant_id)
    .fetch_one(master)
    .await
    .map_err(map_db_error)?;

    let pool = match pool_for_tenant(master, tenant_id, 2).await {
        Ok(pool) => pool,
        Err(error) => {
            let _ = sqlx::query(
                "UPDATE shared.tenant_migration_runs SET status='failed', error=$2, finished_at=now() WHERE id=$1",
            )
            .bind(run)
            .bind(format!("{error:?}"))
            .execute(master)
            .await;
            return Err(error);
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

/// True when the deployment declares a production environment.
pub(crate) fn is_production() -> bool {
    ["APP_ENV", "ENVIRONMENT", "RUST_ENV"].iter().any(|key| {
        std::env::var(key)
            .map(|value| matches!(value.to_ascii_lowercase().as_str(), "production" | "prod"))
            .unwrap_or(false)
    })
}

/// Legacy single-database routing is preserved for local development and must
/// be explicitly enabled in production (`ALLOW_LEGACY_TENANT_ROUTING=1`).
fn legacy_tenant_routing_allowed() -> bool {
    !is_production()
        || matches!(
            std::env::var("ALLOW_LEGACY_TENANT_ROUTING").as_deref(),
            Ok("1") | Ok("true") | Ok("TRUE")
        )
}

/// Resolves one tenant's pool without caching (used by the pool manager and by
/// login, which runs before any token exists). Active mapping => tenant database;
/// the platform tenant => control-plane database; any other unmapped tenant
/// fails closed unless legacy routing is explicitly enabled.
/// Per-statement cap on tenant request queries (ms); 0 disables. Protects the
/// database from a runaway query holding a connection forever. The master pool
/// is intentionally left uncapped so migrations and control-plane jobs can run long.
fn statement_timeout_ms() -> u64 {
    std::env::var("DB_STATEMENT_TIMEOUT_MS")
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(60_000)
}

pub async fn pool_for_tenant(
    master: &Db,
    tenant_id: Uuid,
    max_connections: u32,
) -> Result<Db, ApiError> {
    let row: Option<(String, Option<String>, String, Option<String>)> = sqlx::query_as(
        "SELECT status, db_url, db_name, secret_ref FROM shared.tenant_databases WHERE tenant_id = $1",
    )
    .bind(tenant_id)
    .fetch_optional(master)
    .await
    .map_err(map_db_error)?;

    let invalid_url = |e: sqlx::Error| {
        tracing::error!(error = %e, %tenant_id, "invalid tenant database url");
        ApiError::Internal
    };
    let options = match row {
        Some((status, Some(url), _, _)) if status == "active" => url
            .parse::<sqlx::postgres::PgConnectOptions>()
            .map_err(invalid_url)?,
        // Dedicated server credentials are stored encrypted in the registry.
        Some((status, None, _, Some(secret_ref))) if status == "active" => {
            resolve_secret(master, &secret_ref)
                .await?
                .parse::<sqlx::postgres::PgConnectOptions>()
                .map_err(invalid_url)?
        }
        // Legacy rows keep credentials in the environment: reuse the master
        // connection options and only switch the database name.
        Some((status, None, db_name, None)) if status == "active" => {
            master.connect_options().as_ref().clone().database(&db_name)
        }
        Some((status, _, _, _)) if status == "suspended" => return Err(ApiError::Forbidden),
        Some((status, _, _, _)) if status == "provisioning" || status == "pending" => {
            return Err(ApiError::Conflict("tenant database is provisioning".into()));
        }
        Some((status, _, _, _)) if status == "failed" => {
            return Err(ApiError::Conflict(
                "tenant database provisioning failed".into(),
            ));
        }
        Some((status, _, _, _)) => {
            return Err(ApiError::Conflict(format!(
                "tenant database unavailable: {status}"
            )));
        }
        None => {
            // The platform operator legitimately lives in the control-plane database.
            let platform_slug =
                std::env::var("PLATFORM_TENANT_SLUG").unwrap_or_else(|_| "platform".into());
            let slug: Option<String> =
                sqlx::query_scalar("SELECT slug FROM org.tenants WHERE id = $1")
                    .bind(tenant_id)
                    .fetch_optional(master)
                    .await
                    .map_err(map_db_error)?;
            if slug.as_deref() == Some(platform_slug.as_str()) {
                return Ok(master.clone());
            }
            // Explicit opt-in for pre-multi-tenant deployments only. In
            // production this is off: a missing mapping fails closed. Local
            // development keeps legacy routing so a single-database stack works.
            if legacy_tenant_routing_allowed() {
                tracing::warn!(
                    %tenant_id,
                    "no tenant database mapping; using master database (legacy single-database mode)"
                );
                return Ok(master.clone());
            }
            return Err(ApiError::Conflict(
                "tenant database is not provisioned".into(),
            ));
        }
    };

    let statement_timeout = statement_timeout_ms();
    sqlx::postgres::PgPoolOptions::new()
        .max_connections(max_connections)
        .acquire_timeout(Duration::from_secs(5))
        // RLS pilot: bind the request's tenant (task-local set by
        // tenant_db_middleware) to every connection this pool hands out.
        .after_connect(move |conn, _meta| {
            Box::pin(async move {
                apply_tenant_guc(conn).await?;
                if statement_timeout > 0 {
                    // Parameterized: SET itself cannot take a bind, set_config can.
                    sqlx::query("SELECT set_config('statement_timeout', $1, false)")
                        .bind(format!("{statement_timeout}ms"))
                        .execute(conn)
                        .await?;
                }
                Ok(())
            })
        })
        .before_acquire(|conn, _meta| {
            Box::pin(async move {
                apply_tenant_guc(conn).await?;
                Ok(true)
            })
        })
        .connect_with(options)
        .await
        .map_err(|e| {
            tracing::error!(error = %e, %tenant_id, "tenant db connect failed");
            ApiError::Internal
        })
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
           (tenant_id, aggregate_type, aggregate_id, event_type, payload, schema_version)
           VALUES ($1, $2, $3, $4, $5, 1)"#,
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
/// Bounds how long a suspended tenant keeps working with an existing session:
/// one indexed registry query per tenant per window, so keep it short.
const MAPPING_TTL: Duration = Duration::from_secs(5);

struct CachedPool {
    pool: Db,
    checked_at: std::time::Instant,
    /// Registry row the pool was built from. Revalidation compares this so an
    /// unchanged mapping reuses the pool instead of reconnecting.
    mapping: String,
}

/// Fingerprint of the tenant's registry row, in memory only. `db_url` may
/// carry credentials, so this is never logged.
async fn tenant_mapping_fingerprint(master: &Db, tenant_id: Uuid) -> Result<String, ApiError> {
    let row: Option<(String, Option<String>, String, Option<String>)> = sqlx::query_as(
        "SELECT status, db_url, db_name, secret_ref FROM shared.tenant_databases WHERE tenant_id = $1",
    )
    .bind(tenant_id)
    .fetch_optional(master)
    .await
    .map_err(map_db_error)?;
    Ok(match row {
        Some((status, url, name, secret)) => format!(
            "mapped:{status}:{}:{name}:{}",
            url.unwrap_or_default(),
            secret.unwrap_or_default()
        ),
        None => "unmapped".to_string(),
    })
}

/// Default cap on cached tenant pools per service process. Each cached pool
/// holds up to `max_connections` physical connections, so the registry must
/// stay bounded as tenant count grows: with 15 services × 32 pools × 5
/// connections the worst case is already 2,400 — tune per deployment via
/// `TENANT_POOL_CACHE_MAX` against PostgreSQL `max_connections`.
const DEFAULT_MAX_CACHED_POOLS: usize = 32;

#[derive(Clone)]
pub struct TenantPools {
    master: Db,
    pools: std::sync::Arc<RwLock<HashMap<Uuid, CachedPool>>>,
    max_connections: u32,
    max_cached_pools: usize,
}

impl TenantPools {
    pub fn new(master: Db, max_connections: u32) -> Self {
        let max_cached_pools = std::env::var("TENANT_POOL_CACHE_MAX")
            .ok()
            .and_then(|v| v.parse::<usize>().ok())
            .unwrap_or(DEFAULT_MAX_CACHED_POOLS)
            .clamp(1, 1024);
        Self {
            master,
            pools: std::sync::Arc::new(RwLock::new(HashMap::new())),
            max_connections,
            max_cached_pools,
        }
    }

    /// Number of tenant pools currently cached (observability/tests).
    pub async fn cached_count(&self) -> usize {
        self.pools.read().await.len()
    }

    pub fn master(&self) -> &Db {
        &self.master
    }

    /// Returns a pool for the tenant's physical database.
    /// - active mapping => tenant DB pool
    /// - platform tenant => control-plane database
    /// - unmapped tenant => explicit error (legacy master routing only with
    ///   `ALLOW_LEGACY_TENANT_ROUTING`)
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

        // TTL expired: re-check the registry, but reuse the pool when the
        // mapping is unchanged. Rebuilding it every window would close and
        // reopen every connection for every active tenant.
        let mapping = tenant_mapping_fingerprint(&self.master, tenant_id).await?;
        {
            let mut guard = self.pools.write().await;
            if let Some(entry) = guard.get_mut(&tenant_id)
                && entry.mapping == mapping
            {
                entry.checked_at = std::time::Instant::now();
                return Ok(entry.pool.clone());
            }
        }

        let pool = match pool_for_tenant(&self.master, tenant_id, self.max_connections).await {
            Ok(pool) => pool,
            Err(error) => {
                // Drop a stale pool so a later recovery reconnects cleanly.
                self.evict(tenant_id).await;
                return Err(error);
            }
        };
        let result = {
            let mut guard = self.pools.write().await;
            if !guard.contains_key(&tenant_id)
                && guard.len() >= self.max_cached_pools
                && let Some(victim) = oldest_cached_pool(&guard)
            {
                // Dropping the cache reference is enough: the pool drains via
                // its idle timeout. Never close() a cached pool — a PgPool
                // clone shares the inner pool, and the platform tenant's
                // cached entry aliases the master pool.
                guard.remove(&victim);
            }
            // Replace (never keep) any stale entry: pool_for_tenant just
            // re-read the registry, so its result is the current mapping.
            guard.insert(
                tenant_id,
                CachedPool {
                    pool: pool.clone(),
                    checked_at: std::time::Instant::now(),
                    mapping,
                },
            );
            pool.clone()
        };
        Ok(result)
    }

    /// Drop a cached pool (used after mapping change/suspension). The pool
    /// itself is not closed: see `pool_for` — dropping the reference lets it
    /// drain, while `close()` on a clone would also close the shared master
    /// pool behind the platform tenant's cached entry.
    pub async fn evict(&self, tenant_id: Uuid) {
        self.pools.write().await.remove(&tenant_id);
    }
}

/// Idle-eviction victim: the pool whose registry entry was validated least
/// recently. Active tenants revalidate every `MAPPING_TTL` window, so the
/// oldest entry is the longest-idle one.
fn oldest_cached_pool(map: &HashMap<Uuid, CachedPool>) -> Option<Uuid> {
    map.iter()
        .min_by_key(|(_, entry)| entry.checked_at)
        .map(|(tenant_id, _)| *tenant_id)
}

#[cfg(test)]
mod pool_registry_tests {
    use super::*;

    fn entry_at(secs_ago: u64) -> CachedPool {
        CachedPool {
            // Pool handle is irrelevant to eviction ordering; tests never
            // query through it. A lazily-connecting pool costs nothing here.
            pool: sqlx::postgres::PgPoolOptions::new()
                .connect_lazy("postgres://hrms:pw@localhost:5432/hrms")
                .expect("lazy pool"),
            checked_at: std::time::Instant::now() - Duration::from_secs(secs_ago),
            mapping: String::new(),
        }
    }

    #[tokio::test]
    async fn eviction_picks_longest_idle_pool() {
        let mut map = HashMap::new();
        let fresh = Uuid::new_v4();
        let stale = Uuid::new_v4();
        let mid = Uuid::new_v4();
        map.insert(fresh, entry_at(1));
        map.insert(stale, entry_at(3600));
        map.insert(mid, entry_at(60));
        assert_eq!(oldest_cached_pool(&map), Some(stale));
        map.remove(&stale);
        assert_eq!(oldest_cached_pool(&map), Some(mid));
    }

    #[test]
    fn eviction_on_empty_registry_is_none() {
        assert_eq!(oldest_cached_pool(&HashMap::new()), None);
    }
}

/// Axum middleware that swaps the request's `Db` extension for the authenticated
/// tenant's database pool. Add it as the innermost layer (before the service's
/// Extension layers) and provide `TenantPools` as a request Extension. Without
/// `TenantPools` (unit tests) it is a pass-through. Requests without a bearer
/// token (login, health, internal calls) keep the master database.
///
/// RLS pilot: the resolved tenant is scoped around the rest of the request as
/// a task-local. Pool hooks (see `apply_tenant_guc`) read it and set
/// `app.tenant_id` on every connection acquired while the request runs, so the
/// setting follows the request's pool connection path instead of one pinned
/// connection. Outside a request the hooks clear it and the RLS policies stay
/// permissive.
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
        // Support access: a platform identity may only reach a tenant database
        // with a valid, unexpired, unrevoked grant (x-support-grant-id +
        // x-support-tenant-id) whose scopes cover this path. Invalid grant
        // headers fail closed with 403 instead of falling back to the master.
        let grant_id = request
            .headers()
            .get("x-support-grant-id")
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.parse::<Uuid>().ok());
        let grant_tenant = request
            .headers()
            .get("x-support-tenant-id")
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.parse::<Uuid>().ok());

        if grant_id.is_some() || grant_tenant.is_some() {
            let master = pools.master().clone();
            let platform_slug =
                std::env::var("PLATFORM_TENANT_SLUG").unwrap_or_else(|_| "platform".into());
            let is_platform: bool = sqlx::query_scalar(
                "SELECT EXISTS (SELECT 1 FROM org.tenants WHERE id = $1 AND slug = $2)",
            )
            .bind(claims.tid)
            .bind(&platform_slug)
            .fetch_one(&master)
            .await
            .unwrap_or(false);

            if is_platform {
                let Some(grant_id) = grant_id else {
                    return ApiError::Forbidden.into_response();
                };
                let row: Option<(Uuid, serde_json::Value)> = sqlx::query_as(
                    r#"SELECT tenant_id, scopes FROM shared.support_access_grants
                       WHERE id = $1 AND granted_to = $2
                         AND revoked_at IS NULL AND expires_at > now()"#,
                )
                .bind(grant_id)
                .bind(claims.sub)
                .fetch_optional(&master)
                .await
                .ok()
                .flatten();
                let Some((tenant_id, scopes)) = row else {
                    return ApiError::Forbidden.into_response();
                };
                if grant_tenant.is_some_and(|requested| requested != tenant_id) {
                    return ApiError::Forbidden.into_response();
                }
                let required = match *request.method() {
                    Method::GET | Method::HEAD | Method::OPTIONS => {
                        required_scope(request.uri().path())
                    }
                    // A view grant must not authorize writes; mutations need the
                    // matching non-view permission in the grant.
                    _ => required_write_scope(request.uri().path()),
                };
                let granted: Vec<String> = scopes
                    .as_array()
                    .map(|values| {
                        values
                            .iter()
                            .filter_map(|value| value.as_str().map(str::to_owned))
                            .collect()
                    })
                    .unwrap_or_default();
                if !granted
                    .iter()
                    .any(|scope| scope == "*" || scope == required)
                {
                    return ApiError::Forbidden.into_response();
                }
                match pools.pool_for(tenant_id).await {
                    Ok(pool) => {
                        let _ = sqlx::query(
                            r#"INSERT INTO shared.platform_audit_logs (actor_id, action, target_type, target_id, metadata)
                               VALUES ($1, 'platform.support.access_used', 'organisation', $2, $3)"#,
                        )
                        .bind(claims.sub)
                        .bind(tenant_id)
                        .bind(serde_json::json!({
                            "grant": grant_id, "scope": required, "path": request.uri().path()
                        }))
                        .execute(&master)
                        .await;
                        request.extensions_mut().insert(pool);
                        request
                            .extensions_mut()
                            .insert(hrms_security::EffectiveTenant(tenant_id));
                        return with_tenant_context(tenant_id, next.run(request)).await;
                    }
                    Err(error) => return error.into_response(),
                }
            }
            // Non-platform identities cannot use support grants; ignore headers.
        }

        let master = pools.master().clone();
        let platform_slug =
            std::env::var("PLATFORM_TENANT_SLUG").unwrap_or_else(|_| "platform".into());
        let is_platform: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM org.tenants WHERE id = $1 AND slug = $2)",
        )
        .bind(claims.tid)
        .bind(&platform_slug)
        .fetch_one(&master)
        .await
        .unwrap_or(false);

        if !is_platform && entitlement_checkable(request.uri().path()) {
            let path = request.uri().path().to_string();
            // Fail closed: unmapped tenant routes and entitlement database
            // errors deny access instead of silently bypassing the check.
            let Some(module) = module_for_path(&path) else {
                tracing::warn!(tenant_id = %claims.tid, %path, "no module ownership mapping for tenant route; failing closed");
                return ApiError::Forbidden.into_response();
            };
            match evaluate_module_entitlement(&master, claims.tid, module).await {
                Ok(true) => {}
                Ok(false) => {
                    tracing::warn!(tenant_id = %claims.tid, %module, %path, "tenant module not entitled");
                    return ApiError::Forbidden.into_response();
                }
                Err(error) => return error.into_response(),
            }
            if let Some(feature) = feature_for_path(&path) {
                match evaluate_feature_entitlement(&master, claims.tid, feature).await {
                    Ok(true) => {}
                    Ok(false) => {
                        tracing::warn!(tenant_id = %claims.tid, %module, %feature, %path, "tenant feature not entitled");
                        return ApiError::Forbidden.into_response();
                    }
                    Err(error) => return error.into_response(),
                }
            }
        }

        match pools.pool_for(claims.tid).await {
            Ok(pool) => {
                request.extensions_mut().insert(pool);
                return with_tenant_context(claims.tid, next.run(request)).await;
            }
            Err(error) => return error.into_response(),
        }
    }
    next.run(request).await
}

/// Login, health, internal service calls and the platform control plane must
/// stay reachable regardless of tenant module entitlements.
fn entitlement_checkable(path: &str) -> bool {
    !path.starts_with("/api/v1/auth")
        && !path.starts_with("/api/v1/sessions")
        && !path.starts_with("/api/v1/platform")
        && !path.starts_with("/internal/")
        && !path.starts_with("/healthz")
        && !path.starts_with("/readyz")
        && !path.starts_with("/metrics")
}

/// Maps an API path prefix to the support scope required to use a grant on it.
fn required_scope(path: &str) -> &'static str {
    match path.split('/').nth(3).unwrap_or("") {
        "employees" => "employee.view",
        "leave" => "leave.view",
        "attendance" => "attendance.view",
        "payroll" => "payroll.view",
        "recruitment" => "recruitment.view",
        "performance" => "performance.view",
        "learning" => "learning.view",
        "expenses" => "expense.view",
        "servicedesk" => "servicedesk.view",
        "onboarding" => "onboarding.view",
        "connect" => "connect.use",
        "organization" | "organizations" => "organization.manage",
        "notifications" => "notification.view",
        "assets" => "asset.view",
        "workforce" => "workforce.view",
        "documents" => "documents.view",
        "ai" => "ai.use",
        "forms" => "documents.view",
        "reports" | "dashboards" => "reports.export",
        "workflows" | "workflow-instances" => "documents.view",
        _ => "support.access",
    }
}

/// Scope required for a mutation on a granted path: the view scope never
/// covers writes, so a read-only grant cannot create, update or delete.
fn required_write_scope(path: &str) -> &'static str {
    match path.split('/').nth(3).unwrap_or("") {
        "employees" => "employee.create",
        "leave" => "leave.apply",
        "attendance" => "attendance.manage",
        "payroll" => "payroll.process",
        "recruitment" => "recruitment.manage",
        "performance" => "performance.manage",
        "learning" => "learning.manage",
        "expenses" => "expense.approve",
        "servicedesk" => "servicedesk.manage",
        "onboarding" => "onboarding.manage",
        "connect" => "connect.use",
        "organization" | "organizations" => "organization.manage",
        "notifications" => "notification.manage",
        "assets" => "asset.manage",
        "workforce" => "workforce.manage",
        "documents" => "documents.manage",
        "ai" => "ai.use",
        "forms" => "documents.manage",
        "reports" | "dashboards" => "reports.export",
        "workflows" | "workflow-instances" => "documents.manage",
        _ => "support.access",
    }
}

// ------------------------------------------------------------ Entitlement engine

/// Segment-based route-to-module mapping. Never prefix matching: the module
/// is decided by exact path segments, so unregistered shapes fail closed
/// (None) instead of inheriting a neighbour's entitlement.
pub fn module_for_path(path: &str) -> Option<&'static str> {
    let mut segments = path.trim_matches('/').split('/');
    let _api = segments.next()?;
    let _v1 = segments.next()?;
    let seg = segments.next()?;
    let sub = segments.next().unwrap_or("");
    Some(match seg {
        "employees" => "employees",
        "organization" | "organizations" => "organization",
        "leave" => "leave",
        "attendance" => "attendance",
        "payroll" => {
            if sub == "benefits" {
                "benefits"
            } else {
                "payroll"
            }
        }
        "recruitment" => "recruitment",
        "performance" => {
            if matches!(sub, "recognitions" | "engagement" | "skills" | "succession") {
                "engagement"
            } else {
                "performance"
            }
        }
        "learning" => "learning",
        "expenses" => {
            if sub == "travel" {
                "travel"
            } else {
                "expenses"
            }
        }
        "servicedesk" => {
            if sub == "posh-cases" {
                "posh"
            } else {
                "servicedesk"
            }
        }
        "onboarding" => "onboarding",
        "connect" => "connect",
        "projects" => "projects",
        "notifications" => "notifications",
        "assets" => "assets",
        "workforce" => "workforce",
        "documents" => "documents",
        "ai" => "ai_assistant",
        "forms" => "forms",
        "schools" | "students" | "health" | "pharmacy" | "classes" | "sections"
        | "academic-years" => "school_health",
        "reports" | "dashboards" => {
            // School Health reports live under /api/v1/reports/dashboard,
            // /api/v1/reports/institution-types, /api/v1/reports/health-room,
            // /api/v1/reports/health-camps, /api/v1/reports/medicines and the
            // export endpoints. The legacy org report builder presets/execute
            // endpoints remain under the "reports" module.
            if matches!(
                sub,
                "dashboard"
                    | "institution-types"
                    | "health-room"
                    | "health-camps"
                    | "medicines"
                    | "exports"
            ) {
                "school_health"
            } else {
                "reports"
            }
        }
        "workflows" | "workflow-instances" => "workflows",
        _ => return None,
    })
}

/// Feature-level gating for the paths that carry a feature code.
pub fn feature_for_path(path: &str) -> Option<&'static str> {
    let seg = path.trim_matches('/').split('/').nth(2)?;
    match seg {
        "ai" => Some("ai.assistant"),
        "dashboards" => Some("reports.custom"),
        "reports" => {
            // School Health reports share the /api/v1/reports prefix but are
            // governed by the school_health module, not reports.custom.
            let sub = path.trim_matches('/').split('/').nth(3).unwrap_or("");
            if matches!(
                sub,
                "dashboard"
                    | "institution-types"
                    | "health-room"
                    | "health-camps"
                    | "medicines"
                    | "exports"
            ) {
                None
            } else {
                Some("reports.custom")
            }
        }
        _ => None,
    }
}

fn lifecycle_allows(lifecycle: &str) -> bool {
    matches!(lifecycle, "published" | "active" | "deployed")
}

/// Entitlement rows change rarely but are read on every authenticated
/// request; a short TTL keeps that cost near zero while bounding how long a
/// revoke can lag (the tenant pool mapping uses the same 5s window).
const ENTITLEMENT_TTL: Duration = Duration::from_secs(5);
const ENTITLEMENT_CACHE_MAX: usize = 4096;

struct CachedEntitlement {
    value: bool,
    checked_at: std::time::Instant,
}

fn entitlement_cache() -> &'static RwLock<HashMap<(Uuid, String), CachedEntitlement>> {
    static CACHE: std::sync::OnceLock<RwLock<HashMap<(Uuid, String), CachedEntitlement>>> =
        std::sync::OnceLock::new();
    CACHE.get_or_init(|| RwLock::new(HashMap::new()))
}

async fn cached_entitlement(key: &(Uuid, String)) -> Option<bool> {
    let cache = entitlement_cache().read().await;
    cache
        .get(key)
        .filter(|entry| entry.checked_at.elapsed() < ENTITLEMENT_TTL)
        .map(|entry| entry.value)
}

async fn store_entitlement(key: (Uuid, String), value: bool) {
    let mut cache = entitlement_cache().write().await;
    if cache.len() >= ENTITLEMENT_CACHE_MAX {
        cache.retain(|_, entry| entry.checked_at.elapsed() < ENTITLEMENT_TTL);
    }
    cache.insert(
        key,
        CachedEntitlement {
            value,
            checked_at: std::time::Instant::now(),
        },
    );
}

/// Drops every cached entitlement for one tenant. Call after changing module
/// assignments or subscription state so a dependency enabled in one request
/// is visible in the next, instead of waiting for the short TTL.
pub async fn invalidate_module_entitlements(tenant_id: Uuid) {
    let mut cache = entitlement_cache().write().await;
    cache.retain(|(cached_tenant, _), _| *cached_tenant != tenant_id);
}

/// Centralized effective-module evaluation. Fail-closed: database errors
/// propagate as Err; unknown tenant/module and every unmet condition are
/// Ok(false). Global disablement (enabled=false or non-published lifecycle)
/// always denies, regardless of plan or tenant assignment. An explicit
/// tenant assignment may override plan inclusion, never global state.
/// Exception: tenants with no subscription row at all (legacy/bootstrap
/// tenants predating plan provisioning) are treated as unconfigured after
/// the global/dependency/assignment checks pass; provisioned tenants always
/// have a plan row, and a present-but-inactive subscription denies.
/// Results are cached for `ENTITLEMENT_TTL`.
pub async fn evaluate_module_entitlement(
    master: &Db,
    tenant_id: Uuid,
    module: &str,
) -> Result<bool, ApiError> {
    let key = (tenant_id, module.to_string());
    if let Some(value) = cached_entitlement(&key).await {
        return Ok(value);
    }
    let mut visited = std::collections::HashSet::new();
    let value = evaluate_module_inner(master, tenant_id, module, 0, &mut visited).await?;
    store_entitlement(key, value).await;
    Ok(value)
}

/// Plan row for a tenant's subscription. Named so clippy::type_complexity does
/// not flag the four-element tuple in `evaluate_module_inner`.
type PlanRow = (
    String,
    String,
    Option<chrono::DateTime<chrono::Utc>>,
    Option<chrono::DateTime<chrono::Utc>>,
);

fn evaluate_module_inner<'a>(
    master: &'a Db,
    tenant_id: Uuid,
    module: &'a str,
    depth: usize,
    visited: &'a mut std::collections::HashSet<String>,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<bool, ApiError>> + Send + 'a>> {
    Box::pin(async move {
        if depth > 3 || !visited.insert(module.to_string()) {
            return Ok(false);
        }
        let tenant_status: Option<String> =
            sqlx::query_scalar("SELECT status FROM org.tenants WHERE id = $1")
                .bind(tenant_id)
                .fetch_optional(master)
                .await
                .map_err(map_db_error)?;
        if tenant_status.as_deref() != Some("active") {
            return Ok(false);
        }
        let module_row: Option<(bool, String, serde_json::Value)> = sqlx::query_as(
            "SELECT enabled, lifecycle, dependencies FROM shared.product_modules WHERE code = $1",
        )
        .bind(module)
        .fetch_optional(master)
        .await
        .map_err(map_db_error)?;
        let Some((global_enabled, lifecycle, dependencies)) = module_row else {
            return Ok(false);
        };
        if !global_enabled || !lifecycle_allows(&lifecycle) {
            return Ok(false);
        }
        if let Some(deps) = dependencies.as_array() {
            for dep in deps {
                let Some(dep_code) = dep.as_str() else {
                    continue;
                };
                if !evaluate_module_inner(master, tenant_id, dep_code, depth + 1, visited).await? {
                    return Ok(false);
                }
            }
        }
        let assignment: Option<bool> = sqlx::query_scalar(
            "SELECT enabled FROM shared.tenant_module_assignments \
             WHERE tenant_id = $1 AND module_code = $2",
        )
        .bind(tenant_id)
        .bind(module)
        .fetch_optional(master)
        .await
        .map_err(map_db_error)?;
        if let Some(enabled) = assignment {
            return Ok(enabled);
        }
        let plan_row: Option<PlanRow> = sqlx::query_as(
            "SELECT plan, status, trial_ends_at, period_ends_at FROM shared.tenant_subscription_plans \
             WHERE tenant_id = $1",
        )
        .bind(tenant_id)
        .fetch_optional(master)
        .await
        .map_err(map_db_error)?;
        let Some((plan, subscription_status, trial_ends_at, period_ends_at)) = plan_row else {
            // Legacy/bootstrap tenants predating subscription provisioning
            // have no plan row. Global state and explicit assignments above
            // still apply; treat the tenant as unconfigured rather than
            // breaking every route. Provisioned tenants always get a plan
            // row (create + retry paths), so this is not a bypass for them.
            return Ok(true);
        };
        let now = chrono::Utc::now();
        let entitled = match subscription_status.as_str() {
            "active" => period_ends_at.is_none_or(|end| end > now),
            // A trial inside its window gets its plan's modules.
            "trial" => trial_ends_at.is_none_or(|end| end > now),
            _ => false,
        };
        if !entitled {
            return Ok(false);
        }
        let in_plan: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM shared.plan_modules \
             WHERE plan = $1 AND module_code = $2 AND enabled)",
        )
        .bind(&plan)
        .bind(module)
        .fetch_one(master)
        .await
        .map_err(map_db_error)?;
        Ok(in_plan)
    })
}

/// Effective-feature evaluation: parent module entitled + feature globally
/// active + tenant override (when present) permits. Cached for
/// `ENTITLEMENT_TTL` like the module evaluation.
pub async fn evaluate_feature_entitlement(
    master: &Db,
    tenant_id: Uuid,
    feature_code: &str,
) -> Result<bool, ApiError> {
    let key = (tenant_id, format!("feature:{feature_code}"));
    if let Some(value) = cached_entitlement(&key).await {
        return Ok(value);
    }
    let value = evaluate_feature_inner(master, tenant_id, feature_code).await?;
    store_entitlement(key, value).await;
    Ok(value)
}

async fn evaluate_feature_inner(
    master: &Db,
    tenant_id: Uuid,
    feature_code: &str,
) -> Result<bool, ApiError> {
    let row: Option<(String, String)> =
        sqlx::query_as("SELECT module_code, status FROM shared.module_features WHERE code = $1")
            .bind(feature_code)
            .fetch_optional(master)
            .await
            .map_err(map_db_error)?;
    let Some((module_code, status)) = row else {
        return Ok(false);
    };
    if status != "active" {
        return Ok(false);
    }
    if !evaluate_module_entitlement(master, tenant_id, &module_code).await? {
        return Ok(false);
    }
    let override_enabled: Option<bool> = sqlx::query_scalar(
        "SELECT enabled FROM shared.tenant_features \
         WHERE tenant_id = $1 AND feature_code = $2",
    )
    .bind(tenant_id)
    .bind(feature_code)
    .fetch_optional(master)
    .await
    .map_err(map_db_error)?;
    Ok(override_enabled.unwrap_or(true))
}

#[cfg(test)]
mod entitlement_tests {
    use super::{entitlement_checkable, feature_for_path, module_for_path};

    #[test]
    fn segment_mapping_is_exact_not_prefix_based() {
        assert_eq!(module_for_path("/api/v1/employees"), Some("employees"));
        assert_eq!(
            module_for_path("/api/v1/employees/export.csv"),
            Some("employees")
        );
        assert_eq!(module_for_path("/api/v1/employeesXYZ"), None);
        assert_eq!(
            module_for_path("/api/v1/payroll/benefits/plans"),
            Some("benefits")
        );
        assert_eq!(module_for_path("/api/v1/payroll/runs"), Some("payroll"));
        assert_eq!(
            module_for_path("/api/v1/performance/recognitions"),
            Some("engagement")
        );
        assert_eq!(
            module_for_path("/api/v1/performance/goals"),
            Some("performance")
        );
        assert_eq!(module_for_path("/api/v1/expenses/travel"), Some("travel"));
        assert_eq!(module_for_path("/api/v1/expenses/claims"), Some("expenses"));
        assert_eq!(
            module_for_path("/api/v1/servicedesk/posh-cases"),
            Some("posh")
        );
        assert_eq!(
            module_for_path("/api/v1/ai/policy-ask"),
            Some("ai_assistant")
        );
        assert_eq!(module_for_path("/api/v1/workflows"), Some("workflows"));
        assert_eq!(
            module_for_path("/api/v1/workflow-instances/1/advance"),
            Some("workflows")
        );
        assert_eq!(module_for_path("/api/v1/unknown-thing"), None);
        assert_eq!(feature_for_path("/api/v1/ai/letter"), Some("ai.assistant"));
        assert_eq!(
            feature_for_path("/api/v1/reports/execute"),
            Some("reports.custom")
        );
        assert_eq!(feature_for_path("/api/v1/employees"), None);
        // School Health surfaces map to the school_health module; the legacy
        // report builder keeps its feature gate.
        assert_eq!(
            module_for_path("/api/v1/schools/abc"),
            Some("school_health")
        );
        assert_eq!(
            module_for_path("/api/v1/classes/abc/sections"),
            Some("school_health")
        );
        assert_eq!(
            module_for_path("/api/v1/academic-years/abc/activate"),
            Some("school_health")
        );
        assert_eq!(module_for_path("/api/v1/students"), Some("school_health"));
        assert_eq!(
            module_for_path("/api/v1/health/camps"),
            Some("school_health")
        );
        assert_eq!(
            module_for_path("/api/v1/pharmacy/stock/receipts"),
            Some("school_health")
        );
        assert_eq!(
            module_for_path("/api/v1/reports/dashboard"),
            Some("school_health")
        );
        assert_eq!(
            module_for_path("/api/v1/reports/health-room"),
            Some("school_health")
        );
        assert_eq!(
            module_for_path("/api/v1/reports/exports/123"),
            Some("school_health")
        );
        assert_eq!(module_for_path("/api/v1/reports/presets"), Some("reports"));
        assert_eq!(module_for_path("/api/v1/reports/execute"), Some("reports"));
        assert_eq!(feature_for_path("/api/v1/reports/dashboard"), None);
        assert_eq!(
            feature_for_path("/api/v1/reports/execute"),
            Some("reports.custom")
        );
        // Canonical plural spelling shares the organization module.
        assert_eq!(
            module_for_path("/api/v1/organizations/123/departments"),
            Some("organization")
        );
        assert_eq!(
            module_for_path("/api/v1/projects/abc/tasks"),
            Some("projects")
        );
        // Identity routes stay reachable regardless of entitlements.
        assert!(!entitlement_checkable("/api/v1/sessions"));
        assert!(!entitlement_checkable("/api/v1/sessions/abc"));
        assert!(entitlement_checkable("/api/v1/organizations"));
    }
}

#[cfg(test)]
mod tenant_context_tests {
    use super::{current_tenant_context, with_tenant_context};
    use uuid::Uuid;

    #[tokio::test]
    async fn tenant_context_exists_only_inside_the_request_scope() {
        assert_eq!(current_tenant_context(), None);
        let tenant_id = Uuid::new_v4();
        let seen = with_tenant_context(tenant_id, async { current_tenant_context() }).await;
        assert_eq!(seen, Some(tenant_id));
        assert_eq!(current_tenant_context(), None);
    }
}
