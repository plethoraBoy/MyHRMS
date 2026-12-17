//! Provisions two real PostgreSQL databases and verifies TenantPools isolation.
//! Requires DATABASE_URL with CREATEDB privilege (the local dev role qualifies).

use hrms_common::ApiError;
use hrms_database::{
    TenantPools, connect_and_migrate, encrypt_secret, pool_for_tenant, resolve_secret,
    run_migrations, schema_version, tenant_db_name,
};
use sqlx::PgPool;
use uuid::Uuid;

fn base_url() -> String {
    std::env::var("DATABASE_URL").expect("DATABASE_URL must be set for database tests")
}

fn with_db(url: &str, name: &str) -> String {
    let (base, _) = url.rsplit_once('/').expect("database url has a path");
    format!("{base}/{name}")
}

async fn create_database(master: &PgPool, name: &str) {
    sqlx::query(sqlx::AssertSqlSafe(format!("CREATE DATABASE \"{name}\"")))
        .execute(master)
        .await
        .expect("create test database");
}

async fn drop_database(master: &PgPool, name: &str) {
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "DROP DATABASE IF EXISTS \"{name}\" WITH (FORCE)"
    )))
    .execute(master)
    .await
    .expect("drop test database");
}

#[test]
fn tenant_db_names_are_safe_and_deterministic() {
    assert_eq!(tenant_db_name("Skyview").unwrap(), "skyview_tenant_hrms");
    assert_eq!(
        tenant_db_name("company-b").unwrap(),
        "company_b_tenant_hrms"
    );
    assert!(tenant_db_name("---").is_err());
}

#[sqlx::test]
async fn tenant_pools_resolve_isolated_databases(master: PgPool) {
    run_migrations(&master).await.expect("migrate master");
    let suffix = Uuid::new_v4().simple().to_string();
    let db_a = format!("hrms_iso_a_{suffix}");
    let db_b = format!("hrms_iso_b_{suffix}");
    create_database(&master, &db_a).await;
    create_database(&master, &db_b).await;
    let url_a = with_db(&base_url(), &db_a);
    let url_b = with_db(&base_url(), &db_b);

    let tenant_a = Uuid::new_v4();
    let tenant_b = Uuid::new_v4();

    let pool_a = connect_and_migrate(&url_a).await.expect("migrate A");
    let pool_b = connect_and_migrate(&url_b).await.expect("migrate B");
    let master_version = schema_version(&master).await.unwrap();
    assert_eq!(schema_version(&pool_a).await.unwrap(), master_version);
    assert_eq!(schema_version(&pool_b).await.unwrap(), master_version);

    // Each physical database holds only its own tenant's rows.
    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, 'Org A', $2)")
        .bind(tenant_a)
        .bind(format!("a-{suffix}"))
        .execute(&pool_a)
        .await
        .unwrap();
    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, 'Org B', $2)")
        .bind(tenant_b)
        .bind(format!("b-{suffix}"))
        .execute(&pool_b)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO org.companies (tenant_id, name, country_code) VALUES ($1, 'Alpha Co', 'IN')",
    )
    .bind(tenant_a)
    .execute(&pool_a)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO org.companies (tenant_id, name, country_code) VALUES ($1, 'Beta Co', 'IN')",
    )
    .bind(tenant_b)
    .execute(&pool_b)
    .await
    .unwrap();

    // Registry rows live in the master database only.
    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, 'Master A', $2), ($3, 'Master B', $4)")
        .bind(tenant_a)
        .bind(format!("ma-{suffix}"))
        .bind(tenant_b)
        .bind(format!("mb-{suffix}"))
        .execute(&master)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO shared.tenant_databases (tenant_id, db_name, db_url, status)
         VALUES ($1, $2, $3, 'active'), ($4, $5, $6, 'active')",
    )
    .bind(tenant_a)
    .bind(&db_a)
    .bind(&url_a)
    .bind(tenant_b)
    .bind(&db_b)
    .bind(&url_b)
    .execute(&master)
    .await
    .unwrap();

    let pools = TenantPools::new(master.clone(), 4);

    let resolved_a = pools.pool_for(tenant_a).await.expect("resolve A");
    let names_a: Vec<String> = sqlx::query_scalar("SELECT name FROM org.companies ORDER BY name")
        .fetch_all(&resolved_a)
        .await
        .unwrap();
    assert_eq!(names_a, vec!["Alpha Co".to_string()]);

    let resolved_b = pools.pool_for(tenant_b).await.expect("resolve B");
    let names_b: Vec<String> = sqlx::query_scalar("SELECT name FROM org.companies ORDER BY name")
        .fetch_all(&resolved_b)
        .await
        .unwrap();
    assert_eq!(names_b, vec!["Beta Co".to_string()]);

    // Repeated resolution reuses the cached pool instead of reconnecting.
    let again_a = pools.pool_for(tenant_a).await.expect("resolve A again");
    assert_eq!(resolved_a.size(), again_a.size());

    // A suspended tenant is refused, never served from another pool.
    sqlx::query("UPDATE shared.tenant_databases SET status = 'suspended' WHERE tenant_id = $1")
        .bind(tenant_b)
        .execute(&master)
        .await
        .unwrap();
    let fresh = TenantPools::new(master.clone(), 4);
    assert!(matches!(
        fresh.pool_for(tenant_b).await,
        Err(ApiError::Forbidden)
    ));

    // A failed provisioning state is an explicit error, not a silent fallback.
    sqlx::query("UPDATE shared.tenant_databases SET status = 'failed' WHERE tenant_id = $1")
        .bind(tenant_b)
        .execute(&master)
        .await
        .unwrap();
    assert!(matches!(
        fresh.pool_for(tenant_b).await,
        Err(ApiError::Conflict(_))
    ));

    // Unmapped tenants keep the legacy master-database behaviour outside
    // production (DATABASE_URL), never another tenant's database. In production
    // the same call fails closed unless ALLOW_LEGACY_TENANT_ROUTING is set.
    let unmapped = fresh
        .pool_for(Uuid::new_v4())
        .await
        .expect("legacy fallback in development");
    let leaked: i64 =
        sqlx::query_scalar("SELECT count(*) FROM org.companies WHERE name = 'Alpha Co'")
            .fetch_one(&unmapped)
            .await
            .unwrap();
    assert_eq!(leaked, 0);

    drop(resolved_a);
    drop(resolved_b);
    drop(again_a);
    drop(fresh);
    drop(pools);
    pool_a.close().await;
    pool_b.close().await;
    drop_database(&master, &db_a).await;
    drop_database(&master, &db_b).await;
}

#[sqlx::test]
async fn failed_provisioning_is_rolled_back_and_never_activated(master: PgPool) {
    run_migrations(&master).await.expect("migrate master");
    let tenant_id = Uuid::new_v4();
    let slug = format!("cloud{}", tenant_id.simple());
    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, 'Cloud Org', $2)")
        .bind(tenant_id)
        .bind(&slug)
        .execute(&master)
        .await
        .unwrap();

    // A cloud provider without credentials or a provisioning command must fail
    // explicitly, not silently provision a shared database.
    unsafe {
        std::env::set_var("TENANT_DB_PROVIDER", "aws_rds");
        std::env::remove_var("TENANT_DB_PROVISION_COMMAND");
    }
    let result = hrms_database::provision_tenant_database(&master, tenant_id, &slug).await;
    unsafe {
        std::env::remove_var("TENANT_DB_PROVIDER");
    }
    assert!(result.is_err());

    let status: String =
        sqlx::query_scalar("SELECT status FROM shared.tenant_databases WHERE tenant_id = $1")
            .bind(tenant_id)
            .fetch_one(&master)
            .await
            .unwrap();
    assert_eq!(status, "failed");
    let servers: i64 =
        sqlx::query_scalar("SELECT count(*) FROM shared.database_servers WHERE tenant_id = $1")
            .bind(tenant_id)
            .fetch_one(&master)
            .await
            .unwrap();
    assert_eq!(servers, 0);
}

#[sqlx::test]
async fn encrypted_tenant_credentials_route_to_their_server(master: PgPool) {
    run_migrations(&master).await.expect("migrate master");
    let suffix = Uuid::new_v4().simple().to_string();
    let db_name = format!("hrms_secret_{suffix}");
    create_database(&master, &db_name).await;
    let tenant_url = with_db(&base_url(), &db_name);
    let tenant_id = Uuid::new_v4();

    let tenant = connect_and_migrate(&tenant_url)
        .await
        .expect("migrate tenant");
    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, 'Secret Org', $2)")
        .bind(tenant_id)
        .bind(format!("secret-{suffix}"))
        .execute(&tenant)
        .await
        .unwrap();
    tenant.close().await;

    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, 'Secret Org', $2)")
        .bind(tenant_id)
        .bind(format!("secret-{suffix}"))
        .execute(&master)
        .await
        .unwrap();
    let secret_ref = encrypt_secret(&master, &tenant_url)
        .await
        .expect("encrypt credentials");
    assert!(secret_ref.starts_with("enc:"));
    sqlx::query(
        "INSERT INTO shared.tenant_databases (tenant_id, db_name, status, secret_ref)
         VALUES ($1, $2, 'active', $3)",
    )
    .bind(tenant_id)
    .bind(&db_name)
    .bind(&secret_ref)
    .execute(&master)
    .await
    .unwrap();

    // Routing decrypts the stored credential and connects to that organisation's server.
    let routed = pool_for_tenant(&master, tenant_id, 2)
        .await
        .expect("route by encrypted credential");
    let current: String = sqlx::query_scalar("SELECT current_database()")
        .fetch_one(&routed)
        .await
        .unwrap();
    assert_eq!(current, db_name);
    let resolved = resolve_secret(&master, &secret_ref).await.unwrap();
    assert!(resolved.starts_with("postgres://") && resolved.ends_with(&db_name));

    routed.close().await;
    drop_database(&master, &db_name).await;
}
