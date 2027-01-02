-- WM-DOC-01 (additive): presigned-upload lifecycle foundation.
-- Drafted by bot-builder-full-stack; DB schema ownership/review: bot-database-architect-lead.
--
-- Adds upload-intent + quota-reservation state for the S3 direct-upload path,
-- expands document version scan states, and adds additive storage metadata so a
-- version can reference an externally stored object while keeping the existing
-- bytea content path compatible. No applied migration is edited.

-- 1) Version scan-state expansion (keeps existing values).
ALTER TABLE org.document_versions
    DROP CONSTRAINT IF EXISTS document_versions_scan_status_check;
ALTER TABLE org.document_versions
    ADD CONSTRAINT document_versions_scan_status_check
    CHECK (scan_status IN ('unscanned', 'clean', 'infected', 'pending', 'scanning', 'failed', 'quarantined'));

-- 2) Additive storage metadata (bytea path remains valid).
ALTER TABLE org.document_versions
    ADD COLUMN IF NOT EXISTS storage_backend text NOT NULL DEFAULT 'postgres',
    ADD COLUMN IF NOT EXISTS object_key text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS content_sha256 text NOT NULL DEFAULT '';

ALTER TABLE org.document_versions
    ALTER COLUMN content DROP NOT NULL;

ALTER TABLE org.document_versions
    DROP CONSTRAINT IF EXISTS document_versions_content_or_object_check;
ALTER TABLE org.document_versions
    ADD CONSTRAINT document_versions_content_or_object_check
    CHECK (content IS NOT NULL OR object_key <> '');

-- 3) Upload intent: server-side source of truth for presigned uploads.
CREATE TABLE IF NOT EXISTS org.document_upload_intents (
    id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id             uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    document_id           uuid NOT NULL REFERENCES org.documents(id) ON DELETE CASCADE,
    intended_version      integer NOT NULL CHECK (intended_version >= 1),
    object_key            text NOT NULL,
    expected_size_bytes   bigint NOT NULL CHECK (expected_size_bytes > 0),
    content_type          text NOT NULL,
    expected_sha256       text NOT NULL DEFAULT '',
    status                text NOT NULL DEFAULT 'upload_authorized'
                          CHECK (status IN (
                              'upload_requested',
                              'upload_authorized',
                              'upload_pending',
                              'upload_completed',
                              'object_verified',
                              'scan_pending',
                              'scanning',
                              'clean',
                              'rejected',
                              'failed',
                              'expired',
                              'deleted'
                          )),
    scan_status           text NOT NULL DEFAULT 'pending'
                          CHECK (scan_status IN ('pending', 'scanning', 'clean', 'infected', 'failed', 'quarantined')),
    scan_signature        text NOT NULL DEFAULT '',
    idempotency_key       text NOT NULL,
    expires_at            timestamptz NOT NULL,
    created_by_user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    completed_version_id  uuid REFERENCES org.document_versions(id) ON DELETE SET NULL,
    failure_reason        text NOT NULL DEFAULT '',
    created_at            timestamptz NOT NULL DEFAULT now(),
    updated_at            timestamptz NOT NULL DEFAULT now(),
    completed_at          timestamptz,
    UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS document_upload_intents_tenant_status_idx
    ON org.document_upload_intents (tenant_id, status, expires_at);
CREATE INDEX IF NOT EXISTS document_upload_intents_document_idx
    ON org.document_upload_intents (tenant_id, document_id, intended_version);
CREATE UNIQUE INDEX IF NOT EXISTS document_upload_intents_completed_version_uidx
    ON org.document_upload_intents (tenant_id, document_id, intended_version)
    WHERE completed_version_id IS NOT NULL;

-- 4) Quota reservation ledger (reserve on intent, commit on version, release on fail/expire).
CREATE TABLE IF NOT EXISTS org.document_quota_reservations (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    intent_id   uuid NOT NULL REFERENCES org.document_upload_intents(id) ON DELETE CASCADE,
    bytes       bigint NOT NULL CHECK (bytes > 0),
    status      text NOT NULL DEFAULT 'reserved'
                CHECK (status IN ('reserved', 'committed', 'released')),
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (intent_id)
);

CREATE INDEX IF NOT EXISTS document_quota_reservations_tenant_status_idx
    ON org.document_quota_reservations (tenant_id, status);

-- 5) RLS (tables created after 0087/0092 must be explicitly covered).
ALTER TABLE org.document_upload_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE org.document_upload_intents FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON org.document_upload_intents;
CREATE POLICY tenant_isolation ON org.document_upload_intents
    FOR ALL
    USING (
        current_setting('app.tenant_id', true) IS NULL
        OR current_setting('app.tenant_id', true) = ''
        OR tenant_id::text = current_setting('app.tenant_id', true)
    )
    WITH CHECK (
        current_setting('app.tenant_id', true) IS NULL
        OR current_setting('app.tenant_id', true) = ''
        OR tenant_id::text = current_setting('app.tenant_id', true)
    );
DROP POLICY IF EXISTS tenant_context_required ON org.document_upload_intents;
CREATE POLICY tenant_context_required ON org.document_upload_intents
    AS RESTRICTIVE
    USING ((tenant_id)::text = current_setting('app.tenant_id', true));

ALTER TABLE org.document_quota_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE org.document_quota_reservations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON org.document_quota_reservations;
CREATE POLICY tenant_isolation ON org.document_quota_reservations
    FOR ALL
    USING (
        current_setting('app.tenant_id', true) IS NULL
        OR current_setting('app.tenant_id', true) = ''
        OR tenant_id::text = current_setting('app.tenant_id', true)
    )
    WITH CHECK (
        current_setting('app.tenant_id', true) IS NULL
        OR current_setting('app.tenant_id', true) = ''
        OR tenant_id::text = current_setting('app.tenant_id', true)
    );
DROP POLICY IF EXISTS tenant_context_required ON org.document_quota_reservations;
CREATE POLICY tenant_context_required ON org.document_quota_reservations
    AS RESTRICTIVE
    USING ((tenant_id)::text = current_setting('app.tenant_id', true));
