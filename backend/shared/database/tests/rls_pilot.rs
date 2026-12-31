//! RLS pilot (migrations 0080 + 0087 + 0092): proves the tenant_isolation
//! policy filters rows to `app.tenant_id` for a non-owner role, that migration
//! 0092's RESTRICTIVE `tenant_context_required` policy fails CLOSED while no
//! tenant context is set (0 rows, not all rows), rejects cross-tenant writes,
//! and that FORCE RLS is enabled. The privileged migration role is a Postgres
//! superuser in CI/local and still bypasses RLS; the probe role is the real
//! enforcement check.
//!
//! Requires DATABASE_URL. Creating the probe role needs CREATEROLE, which the
//! local development role has; the role is dropped at the end of the test.

use hrms_database::run_migrations;
use sqlx::{AssertSqlSafe, PgPool};
use uuid::Uuid;

/// Rows visible with no context, with an empty context, with tenant A's
/// context, and the SQLSTATE of the cross-tenant insert (None = it succeeded).
type Observations = (Vec<String>, Vec<String>, Vec<String>, Option<String>);

#[sqlx::test]
async fn rls_pilot_filters_only_when_a_tenant_context_is_set(master: PgPool) {
    run_migrations(&master).await.expect("migrate");
    let tenant_a = Uuid::new_v4();
    let tenant_b = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO org.tenants (id, name, slug)
         VALUES ($1, 'RLS Tenant A', $2), ($3, 'RLS Tenant B', $4)",
    )
    .bind(tenant_a)
    .bind(format!("rls-a-{}", tenant_a.simple()))
    .bind(tenant_b)
    .bind(format!("rls-b-{}", tenant_b.simple()))
    .execute(&master)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO org.locations (tenant_id, name, code)
         VALUES ($1, 'A HQ', 'A-HQ'), ($2, 'B HQ', 'B-HQ')",
    )
    .bind(tenant_a)
    .bind(tenant_b)
    .execute(&master)
    .await
    .unwrap();

    // Migration 0092 FORCEs RLS on every tenant_isolation table. The migration
    // role is a superuser in CI/local, so it still bypasses; a non-super owner
    // would now be constrained too.
    let (rls_enabled, forced): (bool, bool) = sqlx::query_as(
        "SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'org.locations'::regclass",
    )
    .fetch_one(&master)
    .await
    .unwrap();
    assert!(rls_enabled, "pilot table must have RLS enabled");
    assert!(forced, "0092 must FORCE RLS on tenant_isolation tables");
    let mut owner_conn = master.acquire().await.unwrap();
    sqlx::query("SELECT set_config('app.tenant_id', $1, false)")
        .bind(tenant_a.to_string())
        .execute(&mut *owner_conn)
        .await
        .unwrap();
    let owner_sees: i64 = sqlx::query_scalar("SELECT count(*) FROM org.locations")
        .fetch_one(&mut *owner_conn)
        .await
        .unwrap();
    // Superuser migration role bypasses even FORCE; this assertion documents
    // the CI/local role, not the runtime tenant role (probed below).
    assert_eq!(owner_sees, 2, "superuser migration role bypasses RLS");
    sqlx::query("RESET app.tenant_id")
        .execute(&mut *owner_conn)
        .await
        .unwrap();
    drop(owner_conn);

    // A non-owner role is the only role RLS applies to.
    let role = format!("rls_probe_{}", Uuid::new_v4().simple());
    sqlx::query(AssertSqlSafe(format!("CREATE ROLE \"{role}\" NOLOGIN")))
        .execute(&master)
        .await
        .expect("create probe role (requires CREATEROLE)");
    for statement in [
        format!("GRANT USAGE ON SCHEMA org TO \"{role}\""),
        format!("GRANT SELECT, INSERT ON org.locations TO \"{role}\""),
        format!("GRANT \"{role}\" TO current_user"),
    ] {
        sqlx::query(AssertSqlSafe(statement))
            .execute(&master)
            .await
            .unwrap();
    }

    // Observations are collected inside the probe role's transaction, cleaned
    // up, and only then asserted: a failing assertion cannot leave the role
    // (or the transaction) behind.
    let observed: Result<Observations, sqlx::Error> = async {
        let mut tx = master.begin().await?;
        sqlx::query(AssertSqlSafe(format!("SET LOCAL ROLE \"{role}\"")))
            .execute(&mut *tx)
            .await?;

        // No tenant context: 0092's RESTRICTIVE policy fails closed (0 rows).
        let all: Vec<String> = sqlx::query_scalar("SELECT name FROM org.locations ORDER BY name")
            .fetch_all(&mut *tx)
            .await?;

        // Empty context behaves like unset (RESET of a custom GUC yields '')
        // and must also hide every row.
        sqlx::query("SELECT set_config('app.tenant_id', '', true)")
            .execute(&mut *tx)
            .await?;
        let all_empty: Vec<String> =
            sqlx::query_scalar("SELECT name FROM org.locations ORDER BY name")
                .fetch_all(&mut *tx)
                .await?;

        // Tenant A's context hides tenant B's rows.
        sqlx::query("SELECT set_config('app.tenant_id', $1, true)")
            .bind(tenant_a.to_string())
            .execute(&mut *tx)
            .await?;
        let only_a: Vec<String> =
            sqlx::query_scalar("SELECT name FROM org.locations ORDER BY name")
                .fetch_all(&mut *tx)
                .await?;

        // ... and rejects writes addressed to tenant B (WITH CHECK).
        let write = sqlx::query(
            "INSERT INTO org.locations (tenant_id, name, code) VALUES ($1, 'B sneaky', 'B-X')",
        )
        .bind(tenant_b)
        .execute(&mut *tx)
        .await;
        let write_code = match write {
            Err(sqlx::Error::Database(db)) => {
                Some(db.code().as_deref().unwrap_or_default().to_string())
            }
            Ok(_) => None,
            Err(other) => return Err(other),
        };

        tx.rollback().await?;
        Ok((all, all_empty, only_a, write_code))
    }
    .await;

    // Cleanup before asserting so a failed observation still drops the role.
    for statement in [
        format!("REVOKE ALL ON org.locations FROM \"{role}\""),
        format!("REVOKE ALL ON SCHEMA org FROM \"{role}\""),
        format!("REVOKE \"{role}\" FROM current_user"),
        format!("DROP ROLE \"{role}\""),
    ] {
        sqlx::query(AssertSqlSafe(statement))
            .execute(&master)
            .await
            .unwrap();
    }

    let (all, all_empty, only_a, write_code) = observed.expect("RLS probe queries");
    assert!(
        all.is_empty(),
        "unset app.tenant_id must return 0 rows (fail closed), got {all:?}"
    );
    assert!(
        all_empty.is_empty(),
        "empty app.tenant_id must return 0 rows (fail closed), got {all_empty:?}"
    );
    assert_eq!(only_a, vec!["A HQ"], "tenant A cannot see tenant B rows");
    assert_eq!(
        write_code.as_deref(),
        Some("42501"),
        "cross-tenant insert must be rejected by the RLS policy"
    );
}
