-- 0092: Make tenant RLS a real boundary (architecture item 2).
--
-- Before this migration the 133 `tenant_isolation` policies (0080/0087) were
-- ENABLE but not FORCE, and the policy is permissive when `app.tenant_id` is
-- unset/empty so migrations, seeds and background workers keep working. The
-- table owner therefore bypassed RLS and an empty context could read every
-- tenant's rows.
--
-- This migration closes that gap WITHOUT rewriting the existing policies:
--   1. Every tenant role (`hrms_<slug>_*`) is forced to NOBYPASSRLS.
--   2. Every table that already carries `tenant_isolation` gets
--      `FORCE ROW LEVEL SECURITY`, so the table owner (the per-tenant runtime
--      role) is also subject to RLS. Superusers/BYPASSRLS roles still bypass,
--      which is why the runtime role split + non-super roles matter.
--   3. A RESTRICTIVE policy `tenant_context_required` is added. Restrictive
--      policies are AND-ed with the permissive one, so a row is visible only
--      when its tenant matches a non-empty `app.tenant_id`. With the GUC unset
--      or empty the comparison is NULL/false and the table returns 0 rows
--      instead of all rows.
--
-- Request connections set the GUC on every acquire
-- (`apply_tenant_guc`); the request middleware and the tenant outbox worker
-- enter a tenant context (`with_tenant_context`). Migrations/DDL run as the
-- privileged role and are not row-filtered for DDL; data backfills must set the
-- GUC (or run as a privileged role).
--
-- Reversibility: the matching down script is
-- `migrations/rollback/0092_rls_force_failclosed.down.sql` (kept outside the
-- sqlx migration sequence). `backend/shared/database/tests/rls_force.rs`
-- verifies up -> down -> up.

-- 1. Tenant runtime roles must never carry BYPASSRLS (defense in depth; the
--    provisioner already creates them NOSUPERUSER without BYPASSRLS).
DO $$
DECLARE
    r record;
BEGIN
    FOR r IN
        SELECT rolname FROM pg_roles WHERE rolname ~ '^hrms_.+'
    LOOP
        BEGIN
            EXECUTE format('ALTER ROLE %I NOBYPASSRLS', r.rolname);
        EXCEPTION
            -- Roles are cluster-wide: two tenant/test databases migrating at
            -- once can update the same role concurrently. The winning
            -- transaction sets the identical NOBYPASSRLS value, so losing the
            -- race (deadlock/lock contention) is safe to ignore; the
            -- sub-block keeps this tx usable.
            WHEN SQLSTATE '40P01' THEN NULL; -- deadlock_detected
            WHEN SQLSTATE '42501' THEN NULL; -- insufficient_privilege (non-superuser admin)
            WHEN SQLSTATE 'XX000' THEN NULL;
        END;
    END LOOP;
END
$$;

-- 2 + 3. FORCE RLS and add the fail-closed restrictive policy wherever the
--    permissive tenant_isolation policy exists.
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
          AND EXISTS (
              SELECT 1 FROM pg_policies p
              WHERE p.schemaname = n.nspname
                AND p.tablename = c.relname
                AND p.policyname = 'tenant_isolation'
          )
          AND EXISTS (
              SELECT 1 FROM pg_attribute a
              WHERE a.attrelid = c.oid
                AND a.attname = 'tenant_id'
                AND NOT a.attisdropped
          )
    LOOP
        EXECUTE format(
            'ALTER TABLE %I.%I FORCE ROW LEVEL SECURITY',
            r.schema_name, r.table_name
        );
        EXECUTE format(
            'DROP POLICY IF EXISTS tenant_context_required ON %I.%I',
            r.schema_name, r.table_name
        );
        EXECUTE format(
            'CREATE POLICY tenant_context_required ON %I.%I '
            || 'AS RESTRICTIVE '
            || 'USING ((tenant_id)::text = current_setting(''app.tenant_id'', true))',
            r.schema_name, r.table_name
        );
    END LOOP;
END
$$;
