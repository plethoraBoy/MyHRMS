//! Tenant PostgreSQL provisioning.
//!
//! Operator decision (superseding the original dedicated-server design):
//! ONE PostgreSQL server hosts every tenant, with a separate logical
//! database and a dedicated least-privilege role per tenant. Tenant
//! credentials are stored encrypted in the platform database (pgcrypto),
//! never as plaintext URLs.
//!
//! Providers:
//! - `shared_postgres` (default): creates the tenant database + role on the
//!   shared server named by DATABASE_URL (the compose `postgres` service).
//! - `local_docker` (legacy): runs a dedicated Postgres container via the
//!   container CLI and maps a unique host port. Works on Kiri/Docker hosts.
//! - `aws_rds`, `azure_postgres`, `gcp_cloudsql`, `self_hosted`: executed through
//!   `TENANT_DB_PROVISION_COMMAND` (e.g. a Terraform wrapper). The command gets
//!   HRMS_TENANT_ID / HRMS_TENANT_SLUG / HRMS_TENANT_DB_NAME and must print JSON
//!   `{"host","port","username","password"}`. Deprovisioning uses
//!   `TENANT_DB_DEPROVISION_COMMAND`. Cloud credentials and Terraform are the
//!   external prerequisites; nothing is reported as provisioned unless the
//!   command succeeds and the server answers.

use crate::{Db, database_url, map_db_error, schema_version};
use hrms_common::ApiError;
use std::time::{Duration, Instant};
use uuid::Uuid;

const READY_TIMEOUT: Duration = Duration::from_secs(120);

fn env(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|v| !v.trim().is_empty())
}

pub fn provider_kind() -> String {
    env("TENANT_DB_PROVIDER").unwrap_or_else(|| "shared_postgres".into())
}

/// Endpoint of the one shared PostgreSQL server, taken from DATABASE_URL
/// (inside compose that is the `postgres` service hosting admin_hrms).
fn shared_endpoint() -> ServerEndpoint {
    let url = database_url();
    let (admin_user, admin_password) = credentials_from_url(&url);
    let authority = url
        .split('@')
        .nth(1)
        .unwrap_or_default()
        .split('/')
        .next()
        .unwrap_or_default();
    let (host, port) = match authority.split_once(':') {
        Some((h, p)) => (h.to_string(), p.parse().unwrap_or(5432)),
        None => (authority.to_string(), 5432),
    };
    ServerEndpoint {
        host: if host.is_empty() {
            "postgres".into()
        } else {
            host
        },
        port,
        admin_user,
        admin_password,
    }
}

fn tenant_host() -> String {
    env("TENANT_DB_HOST").unwrap_or_else(|| "localhost".into())
}

/// Host the *calling process* uses to reach a published tenant port. On a
/// developer machine that is the published host itself; inside a container
/// localhost is the container, so connections must go through the host
/// gateway (Docker Desktop / Kiri publish ports on the host). An explicit
/// TENANT_DB_CONNECT_HOST always wins.
fn connect_host(published: &str) -> String {
    if let Some(explicit) = env("TENANT_DB_CONNECT_HOST") {
        return explicit;
    }
    let loopback = published == "localhost" || published == "127.0.0.1";
    if loopback && std::path::Path::new("/.dockerenv").exists() {
        "host.docker.internal".into()
    } else {
        published.to_string()
    }
}

/// Key used for credential encryption. Production must supply HRMS_SECRET_KEY
/// from a secrets manager; the derived development key is only for local runs.
fn secret_key() -> Result<String, ApiError> {
    if let Some(key) = env("HRMS_SECRET_KEY") {
        return Ok(key);
    }
    if crate::is_production() {
        tracing::error!("HRMS_SECRET_KEY is required in production");
        return Err(ApiError::Internal);
    }
    tracing::warn!("HRMS_SECRET_KEY is not set; using a development-only encryption key");
    Ok(format!("dev:{}", database_url()))
}

pub async fn encrypt_secret(master: &Db, plaintext: &str) -> Result<String, ApiError> {
    let key = secret_key()?;
    let encrypted: String = sqlx::query_scalar("SELECT encode(pgp_sym_encrypt($1, $2), 'base64')")
        .bind(plaintext)
        .bind(key)
        .fetch_one(master)
        .await
        .map_err(map_db_error)?;
    Ok(format!("enc:{encrypted}"))
}

pub async fn resolve_secret(master: &Db, secret_ref: &str) -> Result<String, ApiError> {
    if let Some(name) = secret_ref.strip_prefix("env:") {
        return env(name).ok_or(ApiError::Internal);
    }
    if let Some(encrypted) = secret_ref.strip_prefix("enc:") {
        // Rotation: new credentials use HRMS_SECRET_KEY, old ones may still be
        // encrypted with HRMS_SECRET_KEY_PREVIOUS until they are re-encrypted.
        let mut keys = vec![secret_key()?];
        if let Some(previous) = env("HRMS_SECRET_KEY_PREVIOUS") {
            keys.push(previous);
        }
        for key in keys {
            match sqlx::query_scalar::<_, String>(
                "SELECT pgp_sym_decrypt(decode($1, 'base64'), $2)",
            )
            .bind(encrypted)
            .bind(key)
            .fetch_one(master)
            .await
            {
                Ok(value) => return Ok(value),
                Err(error) => {
                    tracing::warn!(error = %error, "tenant credential decryption failed with one key");
                }
            }
        }
        tracing::error!("tenant credential could not be decrypted with the configured keys");
        return Err(ApiError::Internal);
    }
    Err(ApiError::Internal)
}

fn sanitize_identifier(value: &str) -> String {
    value
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() {
                c.to_ascii_lowercase()
            } else {
                '_'
            }
        })
        .collect()
}

fn tenant_role(slug: &str, tenant_id: Uuid) -> String {
    let slug = sanitize_identifier(slug);
    let short = tenant_id.simple().to_string();
    let mut role = format!("hrms_{}_{}", &slug[..slug.len().min(40)], &short[..8]);
    role.truncate(63);
    role
}

fn port_from_url(url: &str) -> Option<i32> {
    let host_port = url.rsplit('@').next()?.split('/').next()?;
    host_port.rsplit(':').next()?.parse().ok()
}

fn credentials_from_url(url: &str) -> (String, String) {
    let rest = url
        .strip_prefix("postgres://")
        .or_else(|| url.strip_prefix("postgresql://"))
        .unwrap_or(url);
    let authority = rest.split('/').next().unwrap_or(rest);
    let userinfo = authority.rsplit_once('@').map(|(u, _)| u).unwrap_or("");
    match userinfo.split_once(':') {
        Some((user, password)) => (user.to_string(), password.to_string()),
        None => (userinfo.to_string(), String::new()),
    }
}

async fn allocate_port(master: &Db) -> Result<i32, ApiError> {
    let mut used: Vec<i32> = sqlx::query_scalar("SELECT port FROM shared.database_servers")
        .fetch_all(master)
        .await
        .map_err(map_db_error)?;
    let urls: Vec<String> =
        sqlx::query_scalar("SELECT db_url FROM shared.tenant_databases WHERE db_url IS NOT NULL")
            .fetch_all(master)
            .await
            .map_err(map_db_error)?;
    used.extend(urls.iter().filter_map(|url| port_from_url(url)));
    let mut port = used.into_iter().max().unwrap_or(5433) + 1;
    // The registry can be incomplete (containers from earlier runs or other
    // environments). Never hand out a port that is actually bound.
    while std::net::TcpListener::bind(("127.0.0.1", port as u16)).is_err() {
        port += 1;
        if port > 65000 {
            return Err(ApiError::Conflict("no free database port".into()));
        }
    }
    Ok(port)
}

/// Shell used for provider commands: `cmd /C` on Windows, `sh -c` elsewhere.
fn shell(line: &str) -> tokio::process::Command {
    #[cfg(windows)]
    {
        let mut command = tokio::process::Command::new("cmd");
        command.arg("/C").arg(line);
        command
    }
    #[cfg(not(windows))]
    {
        let mut command = tokio::process::Command::new("sh");
        command.arg("-c").arg(line);
        command
    }
}

async fn command(program: &str, args: &[String]) -> Result<String, String> {
    let output = tokio::process::Command::new(program)
        .args(args)
        .output()
        .await
        .map_err(|e| format!("cannot run {program}: {e}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

async fn docker(args: &[String]) -> Result<String, String> {
    let bin = env("DOCKER_BIN").unwrap_or_else(|| "docker".into());
    command(&bin, args).await
}

fn arg(value: &str) -> String {
    value.to_string()
}

struct ServerEndpoint {
    host: String,
    port: i32,
    admin_user: String,
    admin_password: String,
}

/// Removes the dedicated local development container for a tenant database
/// (the data volume is kept). Used by tenant deletion and tests.
pub async fn remove_local_server_container(db_name: &str) -> Result<(), String> {
    let container = format!("hrms-tenant-{}", db_name.replace('_', "-"));
    // Idempotent: a missing container is not an error.
    let _ = docker(&[arg("rm"), arg("-f"), container]).await;
    Ok(())
}

async fn ensure_local_server(
    tenant_id: Uuid,
    db_name: &str,
    host: &str,
    port: i32,
) -> Result<ServerEndpoint, String> {
    let url = database_url();
    let (admin_user, admin_password) = credentials_from_url(&url);
    let container = format!("hrms-tenant-{}", db_name.replace('_', "-"));
    let volume = format!("hrms-tenant-{}-data", db_name.replace('_', "-"));
    let image = env("TENANT_DB_IMAGE").unwrap_or_else(|| "postgres:17-alpine".into());

    let status = docker(&[
        arg("inspect"),
        arg("-f"),
        arg("{{.State.Status}}"),
        container.clone(),
    ])
    .await;
    match status {
        Ok(state) if state == "running" => {}
        Ok(_) => {
            docker(&[arg("start"), container.clone()]).await?;
        }
        Err(_) => {
            docker(&[
                arg("run"),
                arg("-d"),
                // Tenant DBs must survive host/Kiri restarts (dev machines reboot).
                arg("--restart"),
                arg("unless-stopped"),
                arg("--name"),
                container.clone(),
                arg("-e"),
                format!("POSTGRES_USER={admin_user}"),
                arg("-e"),
                format!("POSTGRES_PASSWORD={admin_password}"),
                arg("-p"),
                format!("{port}:5432"),
                arg("-v"),
                format!("{volume}:/var/lib/postgresql/data"),
                arg("--label"),
                arg("hrms.managed=true"),
                arg("--label"),
                format!("hrms.tenant_id={tenant_id}"),
                arg(&image),
            ])
            .await?;
        }
    }
    tracing::info!(%tenant_id, port, container, "dedicated postgres container ready");
    Ok(ServerEndpoint {
        host: connect_host(host),
        port,
        admin_user,
        admin_password,
    })
}

async fn ensure_command_server(
    tenant_id: Uuid,
    slug: &str,
    db_name: &str,
) -> Result<ServerEndpoint, String> {
    let command_line = env("TENANT_DB_PROVISION_COMMAND").ok_or_else(|| {
        format!(
            "provider '{}' requires TENANT_DB_PROVISION_COMMAND (Terraform or provider CLI) and cloud credentials",
            provider_kind()
        )
    })?;
    let output = shell(&command_line)
        .env("HRMS_TENANT_ID", tenant_id.to_string())
        .env("HRMS_TENANT_SLUG", slug)
        .env("HRMS_TENANT_DB_NAME", db_name)
        .output()
        .await
        .map_err(|e| format!("cannot run provisioning command: {e}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    let parsed: serde_json::Value = serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("provisioning command returned invalid JSON: {e}"))?;
    let field = |name: &str| {
        parsed
            .get(name)
            .and_then(|v| v.as_str())
            .map(|v| v.to_string())
            .ok_or_else(|| format!("provisioning command JSON is missing '{name}'"))
    };
    Ok(ServerEndpoint {
        host: field("host")?,
        port: field("port")?
            .parse()
            .map_err(|_| "invalid port".to_string())?,
        admin_user: field("username")?,
        admin_password: field("password")?,
    })
}

async fn wait_ready(endpoint: &ServerEndpoint) -> Result<Db, String> {
    let url = format!(
        "postgres://{}:{}@{}:{}/postgres",
        endpoint.admin_user, endpoint.admin_password, endpoint.host, endpoint.port
    );
    let deadline = Instant::now() + READY_TIMEOUT;
    let mut last = String::new();
    while Instant::now() < deadline {
        match sqlx::postgres::PgPoolOptions::new()
            .max_connections(1)
            .acquire_timeout(Duration::from_secs(3))
            .connect(&url)
            .await
        {
            Ok(pool) => return Ok(pool),
            Err(error) => {
                last = error.to_string();
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
        }
    }
    Err(format!("server did not become ready: {last}"))
}

async fn create_tenant_database(
    admin: &Db,
    tenant_id: Uuid,
    slug: &str,
    db_name: &str,
) -> Result<(String, String, String), String> {
    let role = tenant_role(slug, tenant_id);
    let password = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    let role_exists: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1)")
            .bind(&role)
            .fetch_one(admin)
            .await
            .map_err(|e| e.to_string())?;
    let sql = if role_exists {
        format!(
            "ALTER ROLE \"{role}\" WITH LOGIN PASSWORD '{password}' NOSUPERUSER NOCREATEDB NOCREATEROLE"
        )
    } else {
        format!(
            "CREATE ROLE \"{role}\" WITH LOGIN PASSWORD '{password}' NOSUPERUSER NOCREATEDB NOCREATEROLE"
        )
    };
    sqlx::query(sqlx::AssertSqlSafe(sql))
        .execute(admin)
        .await
        .map_err(|e| e.to_string())?;

    let db_exists: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = $1)")
            .bind(db_name)
            .fetch_one(admin)
            .await
            .map_err(|e| e.to_string())?;
    if !db_exists {
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "CREATE DATABASE \"{db_name}\" OWNER \"{role}\""
        )))
        .execute(admin)
        .await
        .map_err(|e| e.to_string())?;
    } else {
        // Resumable provisioning: a reused local server/volume may already
        // hold this database under a previous role (e.g. container recreated
        // after external removal). Reclaim ownership so migrations run.
        let owner: Option<String> = sqlx::query_scalar(
            "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = $1",
        )
        .bind(db_name)
        .fetch_optional(admin)
        .await
        .map_err(|e| e.to_string())?;
        if owner.as_deref() != Some(role.as_str()) {
            sqlx::query(sqlx::AssertSqlSafe(format!(
                "ALTER DATABASE \"{db_name}\" OWNER TO \"{role}\""
            )))
            .execute(admin)
            .await
            .map_err(|e| e.to_string())?;
        }
    }
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "REVOKE ALL ON DATABASE \"{db_name}\" FROM PUBLIC"
    )))
    .execute(admin)
    .await
    .map_err(|e| e.to_string())?;
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "GRANT CONNECT, TEMPORARY ON DATABASE \"{db_name}\" TO \"{role}\""
    )))
    .execute(admin)
    .await
    .map_err(|e| e.to_string())?;
    Ok((role, password, db_name.to_string()))
}

/// Ensures the organisation's database server endpoint exists and returns
/// `(server_id, tenant_url)`. The tenant database is created on that server
/// with a dedicated least-privilege role.
pub(crate) async fn provision_server(
    master: &Db,
    tenant_id: Uuid,
    slug: &str,
    db_name: &str,
) -> Result<(Uuid, String), String> {
    let existing: Option<(Uuid, String, i32)> =
        sqlx::query_as("SELECT id, host, port FROM shared.database_servers WHERE tenant_id = $1")
            .bind(tenant_id)
            .fetch_optional(master)
            .await
            .map_err(|e| e.to_string())?;

    let provider = provider_kind();
    let shared = provider == "shared_postgres";
    let host = tenant_host();
    let (server_id, port) = if shared {
        // One shared server for every tenant: reuse the single registry row
        // for this endpoint (unique on host+port) instead of inserting a
        // per-tenant row that would collide with it.
        let ep = shared_endpoint();
        let id: Uuid = match sqlx::query_scalar::<_, Uuid>(
            "SELECT id FROM shared.database_servers WHERE host = $1 AND port = $2 LIMIT 1",
        )
        .bind(&ep.host)
        .bind(ep.port)
        .fetch_optional(master)
        .await
        .map_err(|e| e.to_string())?
        {
            Some(id) => id,
            None => {
                sqlx::query_scalar(
                    "INSERT INTO shared.database_servers (tenant_id, provider, host, port, status)
                     VALUES ($1, $2, $3, $4, 'provisioning') RETURNING id",
                )
                .bind(tenant_id)
                .bind(&provider)
                .bind(&ep.host)
                .bind(ep.port)
                .fetch_one(master)
                .await
                .map_err(|e| e.to_string())?
            }
        };
        sqlx::query(
            "UPDATE shared.database_servers SET status='provisioning', provider=$2, updated_at=now() WHERE id=$1",
        )
        .bind(id)
        .bind(&provider)
        .execute(master)
        .await
        .map_err(|e| e.to_string())?;
        (id, ep.port)
    } else {
        match existing {
            Some((id, _host, port)) => {
                sqlx::query("UPDATE shared.database_servers SET status='provisioning', updated_at=now() WHERE id=$1")
                    .bind(id)
                    .execute(master)
                    .await
                    .map_err(|e| e.to_string())?;
                (
                    id,
                    if port > 0 {
                        port
                    } else {
                        allocate_port(master).await.map_err(|e| format!("{e:?}"))?
                    },
                )
            }
            None => {
                let port = allocate_port(master).await.map_err(|e| format!("{e:?}"))?;
                let id: Uuid = sqlx::query_scalar(
                    "INSERT INTO shared.database_servers (tenant_id, provider, host, port, status)
                     VALUES ($1, $2, $3, $4, 'provisioning') RETURNING id",
                )
                .bind(tenant_id)
                .bind(&provider)
                .bind(&host)
                .bind(port)
                .fetch_one(master)
                .await
                .map_err(|e| e.to_string())?;
                (id, port)
            }
        }
    };

    sqlx::query(
        "INSERT INTO shared.tenant_infrastructure_events (tenant_id, server_id, event, detail)
         VALUES ($1, $2, 'server.provisioning', $3)",
    )
    .bind(tenant_id)
    .bind(server_id)
    .bind(sqlx::types::Json(
        serde_json::json!({ "provider": provider, "host": host, "port": port }),
    ))
    .execute(master)
    .await
    .map_err(|e| e.to_string())?;

    let endpoint = match provider.as_str() {
        "shared_postgres" => shared_endpoint(),
        "local_docker" => ensure_local_server(tenant_id, db_name, &host, port).await?,
        _ => ensure_command_server(tenant_id, slug, db_name).await?,
    };
    sqlx::query(
        "UPDATE shared.database_servers
         SET provider=$2, host=$3, port=$4, updated_at=now() WHERE id=$1",
    )
    .bind(server_id)
    .bind(&provider)
    .bind(&endpoint.host)
    .bind(endpoint.port)
    .execute(master)
    .await
    .map_err(|e| e.to_string())?;
    let admin = wait_ready(&endpoint).await?;
    let (role, password, _) = create_tenant_database(&admin, tenant_id, slug, db_name).await?;
    admin.close().await;

    let tenant_url = format!(
        "postgres://{role}:{password}@{}:{}/{}",
        endpoint.host, endpoint.port, db_name
    );
    Ok((server_id, tenant_url))
}

/// Called when provisioning fails: removes the dedicated server for a
/// tenant that never became active, so a retry starts clean.
pub(crate) async fn cleanup_server(master: &Db, tenant_id: Uuid) {
    let row: Option<(Uuid, String, String, i32, String)> = sqlx::query_as(
        "SELECT id, provider, host, port, status FROM shared.database_servers WHERE tenant_id = $1",
    )
    .bind(tenant_id)
    .fetch_optional(master)
    .await
    .ok()
    .flatten();
    if let Some((server_id, provider, _host, _port, status)) = row {
        if status == "active" {
            return;
        }
        if provider == "local_docker" {
            let db_name: Option<String> = sqlx::query_scalar(
                "SELECT db_name FROM shared.tenant_databases WHERE tenant_id = $1",
            )
            .bind(tenant_id)
            .fetch_optional(master)
            .await
            .ok()
            .flatten();
            if let Some(db_name) = db_name {
                let container = format!("hrms-tenant-{}", db_name.replace('_', "-"));
                let volume = format!("hrms-tenant-{}-data", db_name.replace('_', "-"));
                let _ = docker(&[arg("rm"), arg("-f"), container]).await;
                let _ = docker(&[arg("volume"), arg("rm"), arg("-f"), volume]).await;
            }
        } else if let Some(command_line) = env("TENANT_DB_DEPROVISION_COMMAND") {
            let _ = shell(&command_line)
                .env("HRMS_TENANT_ID", tenant_id.to_string())
                .env("HRMS_SERVER_ID", server_id.to_string())
                .status()
                .await;
        }
        // Guard 0047 blocks registry deletes by default; this cleanup is the
        // one legitimate delete, so it opts in explicitly for its transaction.
        if let Ok(mut tx) = master.begin().await {
            let _ = sqlx::query("SELECT set_config('hrms.allow_destructive', 'on', true)")
                .execute(&mut *tx)
                .await;
            let _ = sqlx::query("DELETE FROM shared.database_servers WHERE id = $1")
                .bind(server_id)
                .execute(&mut *tx)
                .await;
            let _ = tx.commit().await;
        }
        let _ = sqlx::query(
            "UPDATE shared.tenant_databases
             SET status='failed', db_url=NULL, secret_ref=NULL, server_id=NULL,
                 last_error='dedicated server provisioning failed', updated_at=now()
             WHERE tenant_id = $1",
        )
        .bind(tenant_id)
        .execute(master)
        .await;
    }
}

/// Verifies the freshly migrated tenant database is ready and isolated.
pub async fn verify_tenant_database(pool: &Db, tenant_id: Uuid) -> Result<i64, ApiError> {
    let version = schema_version(pool).await.map_err(map_db_error)?;
    if version == 0 {
        return Err(ApiError::Internal);
    }
    let required: i64 = sqlx::query_scalar(
        "SELECT count(DISTINCT schemaname) FROM pg_tables
         WHERE schemaname IN ('auth','org','emp','leave','shared','notify')",
    )
    .fetch_one(pool)
    .await
    .map_err(map_db_error)?;
    if required < 6 {
        return Err(ApiError::Internal);
    }
    let (tenants, foreign): (i64, i64) =
        sqlx::query_as("SELECT count(*), count(*) FILTER (WHERE id <> $1) FROM org.tenants")
            .bind(tenant_id)
            .fetch_one(pool)
            .await
            .map_err(map_db_error)?;
    if tenants != 1 || foreign != 0 {
        return Err(ApiError::Internal);
    }
    Ok(version)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_port_from_connection_url() {
        assert_eq!(
            port_from_url("postgres://hrms:pw@localhost:5434/default_hrms"),
            Some(5434)
        );
        assert_eq!(port_from_url("postgres://hrms:pw@db.internal/hrms"), None);
    }

    #[test]
    fn role_name_is_safe_and_bounded() {
        let id = Uuid::nil();
        let role = tenant_role("Skyview HRMS!", id);
        assert!(role.starts_with("hrms_skyview_hrms_"));
        assert!(role.len() <= 63);
        assert!(role.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'));
    }

    #[test]
    fn identifiers_are_sanitized() {
        assert_eq!(sanitize_identifier("ABC-HR 1"), "abc_hr_1");
    }
}
