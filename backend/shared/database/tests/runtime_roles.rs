//! Items 5 & 6: runtime-role hardening.
//!
//! - The per-tenant runtime role provisioned by the platform is a non-superuser
//!   with NOBYPASSRLS; every existing `hrms_<slug>_*` role must match.
//! - The cross-tenant MASTER outbox relay cannot run under a single tenant GUC
//!   (one batch spans many tenants). Its correct identity is a dedicated
//!   non-superuser SYSTEM role that carries BYPASSRLS (the migration/relay
//!   exception), while an ordinary runtime role is fail-closed without a GUC.

use hrms_database::run_migrations;
use sqlx::{AssertSqlSafe, PgPool};
use uuid::Uuid;

async fn create_role(db: &PgPool, name: &str, attributes: &str) {
    sqlx::query(AssertSqlSafe(format!(
        "CREATE ROLE \"{name}\" NOLOGIN {attributes}"
    )))
    .execute(db)
    .await
    .expect("create role");
}

async fn drop_role_if_exists(db: &PgPool, name: &str) {
    let _ = sqlx::query(AssertSqlSafe(format!("DROP ROLE IF EXISTS \"{name}\"")))
        .execute(db)
        .await;
}

#[sqlx::test]
async fn provisioned_roles_are_least_privilege_and_system_relay_may_bypass(db: PgPool) {
    let app_role = format!("rls_app_{}", Uuid::new_v4().simple());
    let relay_role = format!("rls_relay_{}", Uuid::new_v4().simple());

    create_role(
        &db,
        &app_role,
        "NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS",
    )
    .await;
    create_role(
        &db,
        &relay_role,
        "NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS",
    )
    .await;

    let (app_super, app_bypass): (bool, bool) =
        sqlx::query_as("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = $1")
            .bind(&app_role)
            .fetch_one(&db)
            .await
            .unwrap();
    assert!(!app_super, "runtime role must not be superuser");
    assert!(!app_bypass, "runtime role must not bypass RLS");

    let (relay_super, relay_bypass): (bool, bool) =
        sqlx::query_as("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = $1")
            .bind(&relay_role)
            .fetch_one(&db)
            .await
            .unwrap();
    assert!(!relay_super, "system relay role is still not a superuser");
    assert!(
        relay_bypass,
        "the cross-tenant relay/migrator system role is the deliberate BYPASSRLS exception"
    );

    // Every role provisioned for a real tenant (hrms_<slug>_<id>) matches the
    // least-privilege shape. `hrms` itself (the dev/CI superuser) is excluded
    // by the underscore pattern.
    let offending: Vec<String> = sqlx::query_scalar(
        r#"SELECT rolname FROM pg_roles
           WHERE rolname LIKE 'hrms\_%' ESCAPE '\'
             AND (rolsuper OR rolbypassrls)"#,
    )
    .fetch_all(&db)
    .await
    .unwrap();
    assert!(
        offending.is_empty(),
        "tenant runtime roles must be non-superuser and NOBYPASSRLS: {offending:?}"
    );

    drop_role_if_exists(&db, &app_role).await;
    drop_role_if_exists(&db, &relay_role).await;
}

#[sqlx::test]
async fn master_relay_system_role_reads_all_tenants_without_guc(db: PgPool) {
    run_migrations(&db).await.expect("migrations");
    let tenant_a = Uuid::new_v4();
    let tenant_b = Uuid::new_v4();
    for (id, slug) in [(tenant_a, "relay-a"), (tenant_b, "relay-b")] {
        sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, $2, $3)")
            .bind(id)
            .bind(slug)
            .bind(slug)
            .execute(&db)
            .await
            .unwrap();
    }
    sqlx::query(
        "INSERT INTO org.locations (tenant_id, name, code)
         VALUES ($1, 'A Loc', 'A1'), ($2, 'B Loc', 'B1')",
    )
    .bind(tenant_a)
    .bind(tenant_b)
    .execute(&db)
    .await
    .unwrap();

    let relay_role = format!("rls_relayread_{}", Uuid::new_v4().simple());
    let app_role = format!("rls_appread_{}", Uuid::new_v4().simple());
    create_role(
        &db,
        &relay_role,
        "NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS",
    )
    .await;
    create_role(
        &db,
        &app_role,
        "NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS",
    )
    .await;

    for role in [&relay_role, &app_role] {
        for stmt in [
            format!("GRANT USAGE ON SCHEMA org TO \"{role}\""),
            format!("GRANT SELECT ON org.locations TO \"{role}\""),
            format!("GRANT \"{role}\" TO current_user"),
        ] {
            sqlx::query(AssertSqlSafe(stmt)).execute(&db).await.unwrap();
        }
    }

    // Cross-tenant system relay: BYPASSRLS sees both tenants with no GUC.
    let mut tx = db.begin().await.unwrap();
    sqlx::query(AssertSqlSafe(format!("SET LOCAL ROLE \"{relay_role}\"")))
        .execute(&mut *tx)
        .await
        .unwrap();
    let relay_count: i64 = sqlx::query_scalar("SELECT count(*) FROM org.locations")
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    assert_eq!(
        relay_count, 2,
        "system relay must process the cross-tenant master batch"
    );
    tx.rollback().await.unwrap();

    // Ordinary runtime role with no tenant GUC: fail closed (0 rows).
    let mut tx = db.begin().await.unwrap();
    sqlx::query(AssertSqlSafe(format!("SET LOCAL ROLE \"{app_role}\"")))
        .execute(&mut *tx)
        .await
        .unwrap();
    let app_count: i64 = sqlx::query_scalar("SELECT count(*) FROM org.locations")
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    assert_eq!(
        app_count, 0,
        "runtime role without app.tenant_id sees nothing"
    );
    tx.rollback().await.unwrap();

    for role in [&relay_role, &app_role] {
        for stmt in [
            format!("REVOKE SELECT ON org.locations FROM \"{role}\""),
            format!("REVOKE USAGE ON SCHEMA org FROM \"{role}\""),
            format!("REVOKE \"{role}\" FROM current_user"),
        ] {
            let _ = sqlx::query(AssertSqlSafe(stmt)).execute(&db).await;
        }
        drop_role_if_exists(&db, role).await;
    }
}
