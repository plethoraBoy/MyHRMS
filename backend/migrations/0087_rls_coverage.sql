-- RLS coverage expansion (extends the 0080 pilot).
--
-- Every ordinary table outside the platform/control-plane schemas that has
-- a NOT NULL tenant_id gets the same tenant_isolation policy as the pilot:
-- when the request middleware has set app.tenant_id, only that tenant's
-- rows pass (and cross-tenant writes are rejected by WITH CHECK); when no
-- tenant context is set (background jobs, login, platform operations) the
-- policy passes every row, preserving current behaviour exactly.
--
-- Deliberately excluded:
--   * shared/auth schemas — platform control-plane and identity tables
--     keep today's application-level tenant predicates;
--   * tables whose tenant_id is NULLABLE — those carry platform-default
--     rows (tenant_id NULL) that every tenant legitimately reads
--     (e.g. leave.leave_types), so an equality policy would hide them
--     from a future non-owner role instead of hardening anything.
--
-- ENABLE, not FORCE, for the same reason as the pilot: the table owner
-- (migrations, seeds, provisioning, tests) bypasses RLS, so this changes
-- no existing behaviour. The policies become load-bearing once the app
-- connects with a non-owner role without BYPASSRLS; see
-- docs/SECURITY_HARDENING_STATUS.md ("RLS expansion" blocked slice).

DO $$
DECLARE
    rec record;
BEGIN
    FOR rec IN
        SELECT n.nspname AS schema_name, c.relname AS table_name
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid
             AND a.attname = 'tenant_id'
             AND a.attnotnull
        WHERE c.relkind = 'r'
          AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'shared', 'auth')
        ORDER BY n.nspname, c.relname
    LOOP
        EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY',
                       rec.schema_name, rec.table_name);
        EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I.%I',
                       rec.schema_name, rec.table_name);
        EXECUTE format($policy$
            CREATE POLICY tenant_isolation ON %I.%I
                FOR ALL
                USING (
                    current_setting('app.tenant_id', true) IS NULL
                    OR current_setting('app.tenant_id', true) = ''
                    OR tenant_id::text = current_setting('app.tenant_id', true)
                )
                WITH CHECK (
                    current_setting('app.tenant_id', true) IS NULL
                    OR current_setting('app.tenant_id', true) = ''
                    OR tenant_id::text = current_setting('app.tenant_id', true)
                )
        $policy$, rec.schema_name, rec.table_name);
    END LOOP;
END $$;
