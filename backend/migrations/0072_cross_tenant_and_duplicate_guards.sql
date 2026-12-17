-- Cross-tenant and duplicate-row guards from the 2026-12-17 schema audit
-- (docs/audit/DATABASE_REVIEW.md sections 5-6).
--
-- Unique indexes are guarded: a database that already contains duplicates gets
-- a NOTICE with the cleanup hint instead of a failed startup.

-- A user must never hold another tenant's role. Platform default roles
-- (tenant_id IS NULL) apply to every tenant and remain allowed.
CREATE OR REPLACE FUNCTION auth.guard_user_role_tenant() RETURNS trigger AS $$
DECLARE
    user_tenant uuid;
    role_tenant uuid;
BEGIN
    SELECT tenant_id INTO user_tenant FROM auth.users WHERE id = NEW.user_id;
    SELECT tenant_id INTO role_tenant FROM auth.roles WHERE id = NEW.role_id;
    IF role_tenant IS NOT NULL AND role_tenant <> user_tenant THEN
        RAISE EXCEPTION 'a role from another tenant cannot be assigned to this user';
    END IF;
    RETURN NEW;
END $$ LANGUAGE plpgsql;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'user_roles_tenant_guard') THEN
        CREATE TRIGGER user_roles_tenant_guard
            BEFORE INSERT OR UPDATE ON auth.user_roles
            FOR EACH ROW EXECUTE FUNCTION auth.guard_user_role_tenant();
    END IF;
END $$;

-- One open assignment per asset (returned_at IS NULL marks the open row).
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM org.asset_assignments
        WHERE returned_at IS NULL
        GROUP BY tenant_id, asset_id HAVING count(*) > 1
    ) THEN
        RAISE NOTICE 'skipping asset_assignments_open_uq: an asset has multiple open assignments';
    ELSE
        CREATE UNIQUE INDEX IF NOT EXISTS asset_assignments_open_uq
            ON org.asset_assignments (tenant_id, asset_id) WHERE returned_at IS NULL;
    END IF;
END $$;

-- One active device per key fingerprint; revoked history rows stay.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM connect.devices
        WHERE status = 'active'
        GROUP BY tenant_id, fingerprint HAVING count(*) > 1
    ) THEN
        RAISE NOTICE 'skipping connect_devices_active_fingerprint_uq: duplicate active fingerprints exist';
    ELSE
        CREATE UNIQUE INDEX IF NOT EXISTS connect_devices_active_fingerprint_uq
            ON connect.devices (tenant_id, fingerprint) WHERE status = 'active';
    END IF;
END $$;
