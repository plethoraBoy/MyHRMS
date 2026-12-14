-- Organization master data: office locations and designations (job titles
-- with optional levels), managed by tenant admins and referenced by the
-- setup wizard and future employee-assignment fields.

CREATE TABLE IF NOT EXISTS org.locations (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    name         text NOT NULL,
    code         text NOT NULL,
    city         text NOT NULL DEFAULT '',
    country_code char(2),
    timezone     text NOT NULL DEFAULT 'UTC',
    is_active    boolean NOT NULL DEFAULT true,
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, code)
);
CREATE INDEX IF NOT EXISTS locations_tenant_idx ON org.locations (tenant_id, is_active);

CREATE TABLE IF NOT EXISTS org.designations (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    name       text NOT NULL,
    level      integer CHECK (level IS NULL OR level >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, name)
);
CREATE INDEX IF NOT EXISTS designations_tenant_idx ON org.designations (tenant_id, name);
