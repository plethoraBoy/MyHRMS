-- Document security and quotas: a malware scan verdict recorded per stored
-- document version, and the platform default for the per-tenant document
-- storage quota. Idempotent on purpose: the column/constraint guards make a
-- re-application safe.

ALTER TABLE org.document_versions
    -- 'unscanned' is the honest default while no scanner is configured;
    -- infected content is rejected before the row is ever written.
    ADD COLUMN IF NOT EXISTS scan_status text NOT NULL DEFAULT 'unscanned',
    ADD COLUMN IF NOT EXISTS scan_signature text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS scanned_at timestamptz;

ALTER TABLE org.document_versions
    DROP CONSTRAINT IF EXISTS document_versions_scan_status_check;
ALTER TABLE org.document_versions
    ADD CONSTRAINT document_versions_scan_status_check
    CHECK (scan_status IN ('unscanned', 'clean', 'infected'));

-- Quota checks sum every stored version per tenant.
CREATE INDEX IF NOT EXISTS document_versions_tenant_idx
    ON org.document_versions (tenant_id);

-- Default per-tenant document storage (1 GiB). Tenants override it with the
-- same key in org.tenant_settings; 0 (or a negative value) disables the limit.
INSERT INTO shared.platform_settings (key, value)
VALUES ('storage.document_quota_bytes', '1073741824')
ON CONFLICT (key) DO NOTHING;
