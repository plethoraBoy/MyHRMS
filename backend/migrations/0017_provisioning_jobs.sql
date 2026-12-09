-- Provisioning job history and tenant migration runs (platform database).
CREATE TABLE IF NOT EXISTS shared.provisioning_jobs (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    status      text NOT NULL DEFAULT 'pending',
    step        text NOT NULL DEFAULT 'pending',
    attempts    integer NOT NULL DEFAULT 1,
    error       text,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS provisioning_jobs_tenant_idx
    ON shared.provisioning_jobs (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS shared.tenant_migration_runs (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    status       text NOT NULL,
    from_version bigint,
    to_version   bigint,
    error        text,
    created_at   timestamptz NOT NULL DEFAULT now(),
    finished_at  timestamptz
);
CREATE INDEX IF NOT EXISTS tenant_migration_runs_tenant_idx
    ON shared.tenant_migration_runs (tenant_id, created_at DESC);
