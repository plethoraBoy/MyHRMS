-- 0047: accidental-delete guards for the tenant registry and super admins.
--
-- The master (platform control-plane) database concentrates every tenant's
-- registry rows: losing org.tenants / shared.tenant_databases /
-- shared.database_servers orphans live tenant databases, and losing a
-- super_admin locks the operator out of the platform. The application never
-- deletes from these tables (decommission UPDATEs status; the one cleanup in
-- provisioning.rs opts in explicitly), so accidental or scripted deletes --
-- a stray psql/GUI statement, an over-eager agent -- are blocked here.
--
-- Intentional override (per transaction, never committed silently):
--   BEGIN;
--   SET LOCAL hrms.allow_destructive = 'on';
--   DELETE ...;
--   COMMIT;
-- Note: a superuser can still bypass via session_replication_role or by
-- dropping the triggers. This guards against accidents, not a hostile
-- root-equivalent operator; pair it with backups (scripts/backup-master-db.ps1).

CREATE OR REPLACE FUNCTION shared.guard_registry_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF current_setting('hrms.allow_destructive', true) = 'on' THEN
        IF TG_OP = 'DELETE' THEN
            RETURN OLD;
        END IF;
        RETURN NULL;
    END IF;
    RAISE EXCEPTION
        'destructive % on %.% is restricted by the master-db guard (0047). '
        'If intentional, rerun in a transaction with SET LOCAL hrms.allow_destructive = ''on''',
        TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME
        USING ERRCODE = '42501';
END;
$$;

CREATE OR REPLACE FUNCTION shared.guard_super_admin_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    is_super boolean;
BEGIN
    IF TG_OP <> 'DELETE' THEN
        RETURN NULL;
    END IF;
    IF current_setting('hrms.allow_destructive', true) = 'on' THEN
        RETURN OLD;
    END IF;
    SELECT EXISTS (
        SELECT 1
        FROM auth.user_roles ur
        JOIN auth.roles r ON r.id = ur.role_id
        WHERE ur.user_id = OLD.id AND r.name = 'super_admin'
    ) INTO is_super;
    IF is_super THEN
        RAISE EXCEPTION
            'deleting a super_admin user (%) is restricted by the master-db guard (0047). '
            'If intentional, rerun in a transaction with SET LOCAL hrms.allow_destructive = ''on''',
            OLD.email
            USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
END;
$$;

-- Tenant registry: row deletes and truncates blocked by default.
DROP TRIGGER IF EXISTS trg_guard_tenants_delete ON org.tenants;
CREATE TRIGGER trg_guard_tenants_delete
    BEFORE DELETE ON org.tenants
    FOR EACH ROW EXECUTE FUNCTION shared.guard_registry_delete();

DROP TRIGGER IF EXISTS trg_guard_tenants_truncate ON org.tenants;
CREATE TRIGGER trg_guard_tenants_truncate
    BEFORE TRUNCATE ON org.tenants
    FOR EACH STATEMENT EXECUTE FUNCTION shared.guard_registry_delete();

DROP TRIGGER IF EXISTS trg_guard_tenant_databases_delete ON shared.tenant_databases;
CREATE TRIGGER trg_guard_tenant_databases_delete
    BEFORE DELETE ON shared.tenant_databases
    FOR EACH ROW EXECUTE FUNCTION shared.guard_registry_delete();

DROP TRIGGER IF EXISTS trg_guard_tenant_databases_truncate ON shared.tenant_databases;
CREATE TRIGGER trg_guard_tenant_databases_truncate
    BEFORE TRUNCATE ON shared.tenant_databases
    FOR EACH STATEMENT EXECUTE FUNCTION shared.guard_registry_delete();

DROP TRIGGER IF EXISTS trg_guard_database_servers_delete ON shared.database_servers;
CREATE TRIGGER trg_guard_database_servers_delete
    BEFORE DELETE ON shared.database_servers
    FOR EACH ROW EXECUTE FUNCTION shared.guard_registry_delete();

DROP TRIGGER IF EXISTS trg_guard_database_servers_truncate ON shared.database_servers;
CREATE TRIGGER trg_guard_database_servers_truncate
    BEFORE TRUNCATE ON shared.database_servers
    FOR EACH STATEMENT EXECUTE FUNCTION shared.guard_registry_delete();

-- Super admins: row deletes blocked by default; truncates always blocked.
DROP TRIGGER IF EXISTS trg_guard_super_admin_delete ON auth.users;
CREATE TRIGGER trg_guard_super_admin_delete
    BEFORE DELETE ON auth.users
    FOR EACH ROW EXECUTE FUNCTION shared.guard_super_admin_delete();

DROP TRIGGER IF EXISTS trg_guard_users_truncate ON auth.users;
CREATE TRIGGER trg_guard_users_truncate
    BEFORE TRUNCATE ON auth.users
    FOR EACH STATEMENT EXECUTE FUNCTION shared.guard_registry_delete();
