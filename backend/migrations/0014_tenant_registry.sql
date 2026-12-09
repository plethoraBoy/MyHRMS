-- Platform control-plane registry for tenant database mappings.
-- Default deployment stays on the single shared DATABASE_URL unless a mapping exists.
CREATE TABLE IF NOT EXISTS shared.tenant_databases (
    tenant_id      uuid PRIMARY KEY REFERENCES org.tenants(id) ON DELETE CASCADE,
    db_name        text NOT NULL UNIQUE,
    db_url         text,
    status         text NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'provisioning', 'active', 'failed', 'suspended')),
    last_error     text,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS shared.platform_audit_logs (
    id          bigserial PRIMARY KEY,
    actor_id    uuid,
    action      text NOT NULL,
    target_type text NOT NULL,
    target_id   uuid,
    metadata    jsonb NOT NULL DEFAULT '{}',
    created_at  timestamptz NOT NULL DEFAULT now()
);
