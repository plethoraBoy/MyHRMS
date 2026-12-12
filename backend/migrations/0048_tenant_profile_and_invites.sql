-- Tenant profile/configuration fields edited from the control plane.
ALTER TABLE org.tenants ADD COLUMN IF NOT EXISTS region text;
ALTER TABLE org.tenants ADD COLUMN IF NOT EXISTS timezone text NOT NULL DEFAULT 'UTC';
ALTER TABLE org.tenants ADD COLUMN IF NOT EXISTS locale text NOT NULL DEFAULT 'en-US';
ALTER TABLE org.tenants ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'INR';

CREATE INDEX IF NOT EXISTS tenants_status_idx ON org.tenants (status, lifecycle_state);
CREATE INDEX IF NOT EXISTS provisioning_jobs_tenant_status_idx
    ON shared.provisioning_jobs (tenant_id, status, created_at DESC);

-- Platform administrator invites: token hashes only, single use, expiring.
-- (In-app link delivery; email delivery needs a configured provider.)
CREATE TABLE IF NOT EXISTS auth.platform_admin_invites (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    email       text NOT NULL,
    full_name   text,
    role        text NOT NULL DEFAULT 'tenant_admin',
    token_hash  text NOT NULL UNIQUE,
    expires_at  timestamptz NOT NULL,
    accepted_at timestamptz,
    created_by  uuid NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_admin_invites_email_idx
    ON auth.platform_admin_invites (tenant_id, lower(email));
