//! RLS pilot (migration 0080): proves the tenant_isolation policy filters rows
//! to `app.tenant_id` for a non-owner role, stays permissive while no tenant
//! context is set, rejects cross-tenant writes, and that the table owner keeps
//! bypassing RLS (ENABLE, not FORCE).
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

    // The table owner bypasses RLS (ENABLE, not FORCE), which is what keeps
    // migrations, seeds and tests unchanged.
    let (rls_enabled, forced): (bool, bool) = sqlx::query_as(
        "SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'org.locations'::regclass",
    )
    .fetch_one(&master)
    .await
    .unwrap();
    assert!(rls_enabled, "pilot table must have RLS enabled");
    assert!(
        !forced,
        "pilot must not FORCE RLS: the owner keeps bypassing"
    );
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
    assert_eq!(owner_sees, 2, "owner bypasses RLS");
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

        // No tenant context: permissive, exactly as before the pilot.
        let all: Vec<String> = sqlx::query_scalar("SELECT name FROM org.locations ORDER BY name")
            .fetch_all(&mut *tx)
            .await?;

        // Empty context behaves like unset (RESET of a custom GUC yields '').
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
    assert_eq!(all, vec!["A HQ", "B HQ"], "unset context is permissive");
    assert_eq!(
        all_empty,
        vec!["A HQ", "B HQ"],
        "empty context is permissive"
    );
    assert_eq!(only_a, vec!["A HQ"], "tenant A cannot see tenant B rows");
    assert_eq!(
        write_code.as_deref(),
        Some("42501"),
        "cross-tenant insert must be rejected by the RLS policy"
    );
}
