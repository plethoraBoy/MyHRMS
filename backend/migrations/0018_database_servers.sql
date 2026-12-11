-- Dedicated PostgreSQL server per organisation (one organisation = one server).
-- The platform database keeps control-plane metadata only; tenant credentials
-- are stored encrypted (pgcrypto) and never as plaintext connection strings.

-- Needed on the platform database for credential encryption. Tenant databases
-- migrate as a least-privilege role and simply skip it when not permitted.
DO $$
BEGIN
    CREATE EXTENSION IF NOT EXISTS pgcrypto;
EXCEPTION
    WHEN insufficient_privilege THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS shared.database_servers (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       uuid NOT NULL UNIQUE REFERENCES org.tenants(id) ON DELETE CASCADE,
    provider        text NOT NULL,
    region          text,
    host            text NOT NULL,
    port            integer NOT NULL,
    admin_secret_ref text,
    status          text NOT NULL DEFAULT 'provisioning'
                    CHECK (status IN ('provisioning', 'active', 'failed', 'suspended', 'decommissioned')),
    metadata        jsonb NOT NULL DEFAULT '{}',
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS database_servers_status_idx ON shared.database_servers (status);
CREATE UNIQUE INDEX IF NOT EXISTS database_servers_endpoint_idx ON shared.database_servers (host, port);

ALTER TABLE shared.tenant_databases
    ADD COLUMN IF NOT EXISTS server_id uuid REFERENCES shared.database_servers(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS username text,
    ADD COLUMN IF NOT EXISTS secret_ref text;

-- Tenant subscription plans (control plane).
CREATE TABLE IF NOT EXISTS shared.tenant_subscription_plans (
    tenant_id   uuid PRIMARY KEY REFERENCES org.tenants(id) ON DELETE CASCADE,
    plan        text NOT NULL DEFAULT 'standard',
    status      text NOT NULL DEFAULT 'active',
    limits      jsonb NOT NULL DEFAULT '{}',
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Per-tenant resource usage samples (control plane).
CREATE TABLE IF NOT EXISTS shared.tenant_resource_usage (
    id          bigserial PRIMARY KEY,
    tenant_id   uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    server_id   uuid REFERENCES shared.database_servers(id) ON DELETE SET NULL,
    metric      text NOT NULL,
    value       numeric NOT NULL,
    sampled_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tenant_resource_usage_tenant_idx
    ON shared.tenant_resource_usage (tenant_id, sampled_at DESC);

-- Infrastructure lifecycle events per tenant/server.
CREATE TABLE IF NOT EXISTS shared.tenant_infrastructure_events (
    id          bigserial PRIMARY KEY,
    tenant_id   uuid,
    server_id   uuid,
    event       text NOT NULL,
    detail      jsonb NOT NULL DEFAULT '{}',
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tenant_infrastructure_events_tenant_idx
    ON shared.tenant_infrastructure_events (tenant_id, created_at DESC);
