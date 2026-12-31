-- Rollback for 0092_rls_force_failclosed.sql.
--
-- Restores the 0080/0087 state: drops the restrictive fail-closed policy and
-- turns FORCE RLS back off for every table 0092 changed. The original
-- permissive `tenant_isolation` policies are left untouched.
--
-- This file is intentionally outside the sqlx migration sequence (the repo uses
-- forward-only versioned migrations); apply manually with psql against the
-- target database, e.g.
--   psql "$DATABASE_URL" -f migrations/rollback/0092_rls_force_failclosed.down.sql

DO $$
DECLARE
    r record;
BEGIN
    FOR r IN
        SELECT n.nspname AS schema_name,
               c.relname AS table_name
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind = 'r'
          AND c.relforcerowsecurity = true
          AND EXISTS (
              SELECT 1 FROM pg_policies p
              WHERE p.schemaname = n.nspname
                AND p.tablename = c.relname
                AND p.policyname = 'tenant_context_required'
          )
    LOOP
        EXECUTE format(
            'DROP POLICY IF EXISTS tenant_context_required ON %I.%I',
            r.schema_name, r.table_name
        );
        EXECUTE format(
            'ALTER TABLE %I.%I NO FORCE ROW LEVEL SECURITY',
            r.schema_name, r.table_name
        );
    END LOOP;
END
$$;
