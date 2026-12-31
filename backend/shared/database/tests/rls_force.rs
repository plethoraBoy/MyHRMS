//! Reversibility + enforcement of migration 0092 (FORCE RLS + fail-closed
//! restrictive policy). The full cross-tenant read/write matrix lives in
//! `rls_pilot.rs`; this test proves the migration's up script, its checked-in
//! down script, and re-applying up all work.
//!
//! Requires DATABASE_URL (the `#[sqlx::test]` throwaway database).

use hrms_database::run_migrations;
use sqlx::PgPool;

const UP_SQL: &str = include_str!("../../../migrations/0092_rls_force_failclosed.sql");
const DOWN_SQL: &str =
    include_str!("../../../migrations/rollback/0092_rls_force_failclosed.down.sql");

async fn forced_and_policy(pool: &PgPool) -> (bool, bool) {
    let forced: bool = sqlx::query_scalar(
        "SELECT relforcerowsecurity FROM pg_class WHERE oid = 'org.locations'::regclass",
    )
    .fetch_one(pool)
    .await
    .expect("org.locations exists");
    let policy: Option<String> = sqlx::query_scalar(
        "SELECT policyname FROM pg_policies
         WHERE schemaname = 'org' AND tablename = 'locations'
           AND policyname = 'tenant_context_required'",
    )
    .fetch_optional(pool)
    .await
    .expect("policy lookup");
    (forced, policy.is_some())
}

#[sqlx::test]
async fn force_rls_migration_is_reversible(master: PgPool) {
    run_migrations(&master).await.expect("migrations apply");

    // Up (via the normal migrator) has already forced RLS and added the policy.
    let (forced, has_policy) = forced_and_policy(&master).await;
    assert!(forced, "0092 must FORCE RLS on org.locations");
    assert!(has_policy, "0092 must add tenant_context_required");

    // Apply the checked-in rollback script verbatim.
    sqlx::raw_sql(DOWN_SQL)
        .execute(&master)
        .await
        .expect("down script applies");
    let (forced, has_policy) = forced_and_policy(&master).await;
    assert!(!forced, "rollback must remove FORCE RLS");
    assert!(!has_policy, "rollback must drop the restrictive policy");

    // Re-apply the up script verbatim (it is idempotent).
    sqlx::raw_sql(UP_SQL)
        .execute(&master)
        .await
        .expect("up script re-applies");
    let (forced, has_policy) = forced_and_policy(&master).await;
    assert!(forced, "re-applied up must FORCE RLS again");
    assert!(has_policy, "re-applied up must restore the policy");
}
