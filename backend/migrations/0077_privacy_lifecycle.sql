-- Privacy lifecycle foundation (DPDP/GDPR-style operational tooling).
--
-- These tables back a data-subject request workflow plus consent and
-- retention configuration. They are operational records only: nothing here
-- is a legal compliance determination, and tenants must validate their
-- privacy processes with compliance experts.

CREATE TABLE IF NOT EXISTS shared.privacy_requests (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    request_type    text NOT NULL
                    CHECK (request_type IN ('access', 'correction', 'erasure', 'export')),
    subject_user_id uuid,
    subject_email   text,
    status          text NOT NULL DEFAULT 'received'
                    CHECK (status IN ('received', 'in_review', 'fulfilled', 'rejected', 'cancelled')),
    details         jsonb NOT NULL DEFAULT '{}'::jsonb,
    legal_hold      boolean NOT NULL DEFAULT false,
    due_at          timestamptz,
    decided_by      uuid,
    decided_at      timestamptz,
    decision_note   text,
    created_by      uuid,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    -- A request without any subject identifier cannot be worked.
    CONSTRAINT privacy_requests_subject_present
        CHECK (subject_user_id IS NOT NULL OR subject_email IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS privacy_requests_tenant_idx
    ON shared.privacy_requests (tenant_id, status, created_at DESC);

-- One current consent decision per user and purpose: a change of mind
-- updates the row (granted/policy_version/recorded_at) instead of appending.
CREATE TABLE IF NOT EXISTS shared.consent_records (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    user_id        uuid NOT NULL,
    purpose        text NOT NULL,
    granted        boolean NOT NULL,
    policy_version text NOT NULL,
    recorded_at    timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, user_id, purpose)
);
CREATE INDEX IF NOT EXISTS consent_records_user_idx
    ON shared.consent_records (tenant_id, user_id);

-- tenant_id NULL is the platform-wide default; a tenant row overrides it.
CREATE TABLE IF NOT EXISTS shared.retention_policies (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid REFERENCES org.tenants(id) ON DELETE CASCADE,
    data_class  text NOT NULL,
    retain_days integer NOT NULL CHECK (retain_days > 0),
    legal_basis text,
    updated_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, data_class)
);
-- UNIQUE (tenant_id, data_class) does not constrain NULL tenant_id (NULLs are
-- distinct), so platform defaults get their own partial unique index.
CREATE UNIQUE INDEX IF NOT EXISTS retention_policies_platform_uq
    ON shared.retention_policies (data_class) WHERE tenant_id IS NULL;

INSERT INTO auth.permissions (code, description) VALUES
    ('privacy.manage', 'Manage privacy requests, consents and retention policies')
ON CONFLICT (code) DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code = 'privacy.manage'
WHERE r.tenant_id IS NULL AND r.name IN ('tenant_admin', 'hr_manager', 'super_admin')
ON CONFLICT DO NOTHING;
