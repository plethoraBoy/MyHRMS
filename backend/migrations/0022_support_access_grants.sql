-- Time-limited, reason-based tenant support access grants (control plane).
CREATE TABLE IF NOT EXISTS shared.support_access_grants (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    granted_to  uuid NOT NULL,
    scopes      jsonb NOT NULL DEFAULT '[]'::jsonb,
    reason      text NOT NULL,
    expires_at  timestamptz NOT NULL,
    revoked_at  timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS support_access_grants_tenant_idx
    ON shared.support_access_grants (tenant_id, created_at DESC);
