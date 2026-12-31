//! Item 9: CI guard for RLS coverage.
//!
//! Migration 0092 FORCEs RLS and adds the fail-closed policy to the tables the
//! migration knew about. A tenant table added LATER would silently miss both.
//! This query is the single source of truth for "in-scope tenant table":
//! an ordinary table in a non-control-plane schema with a NOT NULL `tenant_id`
//! (the same scope migration 0087 used). Every such table MUST carry the
//! `tenant_isolation` policy and have FORCE RLS enabled. The test runs in the
//! normal `cargo test` / CI backend job, so an omission fails the build.

use hrms_database::run_migrations;
use sqlx::PgPool;

const VIOLATIONS_SQL: &str = r#"
SELECT n.nspname AS schema_name, c.relname AS table_name
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN pg_attribute a
       ON a.attrelid = c.oid
      AND a.attname = 'tenant_id'
      AND NOT a.attisdropped
      AND a.attnotnull
WHERE c.relkind = 'r'
  AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'shared', 'auth')
  AND (
        NOT EXISTS (
            SELECT 1 FROM pg_policies p
            WHERE p.schemaname = n.nspname
              AND p.tablename = c.relname
              AND p.policyname = 'tenant_isolation'
        )
        OR c.relforcerowsecurity = false
      )
"#;

async fn violations(db: &PgPool) -> Vec<(String, String)> {
    sqlx::query_as(VIOLATIONS_SQL)
        .fetch_all(db)
        .await
        .expect("guard query")
}

#[sqlx::test]
async fn every_tenant_table_has_isolation_policy_and_force(db: PgPool) {
    run_migrations(&db).await.expect("migrations");
    let rows = violations(&db).await;
    assert!(
        rows.is_empty(),
        "tenant tables missing tenant_isolation policy or FORCE RLS: {rows:?}"
    );
}

#[sqlx::test]
async fn guard_detects_a_new_unprotected_tenant_table(db: PgPool) {
    run_migrations(&db).await.expect("migrations");
    // Simulate a developer adding a tenant-owned table without the RLS migration.
    sqlx::query(
        "CREATE TABLE public.zz_rls_guard_probe ( \
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(), \
            tenant_id uuid NOT NULL \
         )",
    )
    .execute(&db)
    .await
    .expect("create probe table");

    let rows = violations(&db).await;
    assert!(
        rows.iter()
            .any(|(schema, table)| schema == "public" && table == "zz_rls_guard_probe"),
        "the guard must flag an unprotected new tenant table, got: {rows:?}"
    );

    sqlx::query("DROP TABLE public.zz_rls_guard_probe")
        .execute(&db)
        .await
        .expect("drop probe table");
}
