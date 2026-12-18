-- RLS defense-in-depth pilot (docs/DATABASE_ARCHITECTURE.md).
--
-- Ten simple tenant tables across schemas get row level security with one
-- permissive policy. When no tenant context is set (`app.tenant_id` unset or
-- empty) the policy passes every row, so background jobs, login, the platform
-- control plane and every legacy caller keep today's behaviour. When the
-- request middleware sets `app.tenant_id`, only that tenant's rows pass and
-- cross-tenant writes are rejected by WITH CHECK.
--
-- ENABLE, not FORCE: the table owner (the role that runs migrations, seeds,
-- provisioning and tests) keeps bypassing RLS, so this migration changes no
-- existing behaviour. The policies are defense-in-depth for a future
-- non-owner application role; they do not replace the application's own
-- `WHERE tenant_id` predicates.
--
-- The GUC is session-scoped on the pool's connection path (see
-- `tenant_db_middleware` in shared/database/src/lib.rs): requests borrow
-- several pooled connections and own no transaction an is_local setting could
-- live in, so every acquire applies the request's tenant and clears it
-- outside a request.
--
-- leave.leave_types is deliberately excluded: tenant_id is NULL for platform
-- default rows that every tenant reads, so a tenant-equality policy would
-- hide them from a non-owner role and change behaviour instead of hardening
-- it.

DO $$
DECLARE
    pilot text;
BEGIN
    FOREACH pilot IN ARRAY ARRAY[
        'org.companies',
        'org.locations',
        'org.designations',
        'leave.holidays',
        'notify.templates',
        'att.policies',
        'proj.projects',
        'learn.programs',
        'expense.categories',
        'servicedesk.categories'
    ]
    LOOP
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', pilot);
        EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %s', pilot);
        EXECUTE format($policy$
            CREATE POLICY tenant_isolation ON %s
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
        $policy$, pilot);
    END LOOP;
END $$;
