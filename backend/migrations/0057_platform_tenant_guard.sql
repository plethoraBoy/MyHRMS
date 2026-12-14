-- The platform tenant (admin_hrms control-plane workspace) must never be
-- suspended, decommissioned, renamed away or deleted: platform sign-in and
-- the MyHRMSAdmin console depend on it. Ordinary tenants remain suspendable.
-- Enforced in the database as defense in depth behind the API guards in the
-- organization service.

CREATE OR REPLACE FUNCTION org.guard_platform_tenant() RETURNS trigger AS $$
BEGIN
    IF OLD.slug = 'platform' THEN
        IF NEW.slug <> 'platform' THEN
            RAISE EXCEPTION 'the platform tenant cannot be renamed'
                USING ERRCODE = 'check_violation';
        END IF;
        IF NEW.status <> 'active' THEN
            RAISE EXCEPTION 'the platform tenant cannot be suspended'
                USING ERRCODE = 'check_violation';
        END IF;
        IF NEW.lifecycle_state IN ('suspended', 'decommissioned') THEN
            RAISE EXCEPTION 'the platform tenant cannot be suspended or decommissioned'
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS tenants_guard_platform ON org.tenants;
CREATE TRIGGER tenants_guard_platform
    BEFORE UPDATE ON org.tenants
    FOR EACH ROW EXECUTE FUNCTION org.guard_platform_tenant();

CREATE OR REPLACE FUNCTION org.guard_platform_tenant_delete() RETURNS trigger AS $$
BEGIN
    IF OLD.slug = 'platform' THEN
        RAISE EXCEPTION 'the platform tenant cannot be deleted'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS tenants_guard_platform_delete ON org.tenants;
CREATE TRIGGER tenants_guard_platform_delete
    BEFORE DELETE ON org.tenants
    FOR EACH ROW EXECUTE FUNCTION org.guard_platform_tenant_delete();
