-- auth.sso_states identified the tenant only by slug, which breaks if a slug
-- is renamed mid-handshake (audit: docs/audit/DATABASE_REVIEW.md section 4).
-- Add the uuid alongside; the slug stays for redirect construction.

ALTER TABLE auth.sso_states ADD COLUMN IF NOT EXISTS tenant_id uuid;

UPDATE auth.sso_states s
SET tenant_id = t.id
FROM org.tenants t
WHERE s.tenant_id IS NULL AND t.slug = s.tenant_slug;

-- NOT VALID: handshake rows whose tenant was removed must not block startup.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'sso_states_tenant_id_fkey'
    ) THEN
        ALTER TABLE auth.sso_states
            ADD CONSTRAINT sso_states_tenant_id_fkey
            FOREIGN KEY (tenant_id) REFERENCES org.tenants (id) ON DELETE CASCADE
            NOT VALID;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS sso_states_tenant_idx ON auth.sso_states (tenant_id);
