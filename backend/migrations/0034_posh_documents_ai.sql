-- POSH confidential cases (service-desk owned), tenant document management
-- with versioning and e-sign requests (organization owned), and the
-- permission seed for the optional AI HR suite (enforced in organization).
-- Tenant-owned tables in each tenant's dedicated database.
--
-- POSH note: posh.* is deliberately NOT granted to tenant_admin by seed.
-- The Internal Committee members must be granted posh.view/posh.manage
-- explicitly (Access management) so confidential cases are need-to-know.

CREATE TABLE IF NOT EXISTS servicedesk.posh_cases (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    case_ref            text NOT NULL,
    subject_employee_id uuid REFERENCES emp.employees(id) ON DELETE SET NULL,
    category            text NOT NULL DEFAULT 'workplace_harassment'
                        CHECK (category IN ('workplace_harassment','sexual_harassment','discrimination','retaliation','other')),
    status              text NOT NULL DEFAULT 'received'
                        CHECK (status IN ('received','inquiry','committee_review','resolved','closed')),
    summary             text NOT NULL,
    outcome             text NOT NULL DEFAULT '',
    received_on         date NOT NULL DEFAULT CURRENT_DATE,
    target_close_on     date,
    created_by_user_id  uuid NOT NULL,
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, case_ref)
);
CREATE INDEX IF NOT EXISTS posh_cases_tenant_idx ON servicedesk.posh_cases (tenant_id, status);

CREATE TABLE IF NOT EXISTS org.documents (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    name              text NOT NULL,
    category          text NOT NULL DEFAULT 'general'
                      CHECK (category IN ('policy','contract','letter','certificate','id_proof','general','other')),
    mime_type         text NOT NULL,
    size_bytes        bigint NOT NULL CHECK (size_bytes >= 0),
    current_version   integer NOT NULL DEFAULT 1 CHECK (current_version >= 1),
    owner_employee_id uuid REFERENCES emp.employees(id) ON DELETE SET NULL,
    text_content      text NOT NULL DEFAULT '',
    created_by_user_id uuid NOT NULL,
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS documents_tenant_idx ON org.documents (tenant_id, category);

CREATE TABLE IF NOT EXISTS org.document_versions (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    document_id     uuid NOT NULL REFERENCES org.documents(id) ON DELETE CASCADE,
    version         integer NOT NULL CHECK (version >= 1),
    content         bytea NOT NULL,
    size_bytes      bigint NOT NULL CHECK (size_bytes >= 0),
    change_note     text NOT NULL DEFAULT '',
    created_by_user_id uuid NOT NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (document_id, version)
);

CREATE TABLE IF NOT EXISTS org.document_signature_requests (
    id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id              uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    document_id            uuid NOT NULL REFERENCES org.documents(id) ON DELETE CASCADE,
    requested_from_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    requested_by_user_id   uuid NOT NULL,
    status                 text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','signed','declined')),
    signature_text         text NOT NULL DEFAULT '',
    signed_at              timestamptz,
    created_at             timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS doc_sig_requests_from_idx ON org.document_signature_requests (requested_from_user_id, status);

-- Permissions and role grants.
INSERT INTO auth.permissions (code, description) VALUES
    ('posh.view', 'Access confidential POSH cases (Internal Committee only)'),
    ('posh.manage', 'Record and work confidential POSH cases (Internal Committee only)'),
    ('documents.view', 'View tenant documents'),
    ('documents.manage', 'Upload, version and request signatures on documents'),
    ('ai.use', 'Use the AI HR assistant suite (all calls audit-logged)')
ON CONFLICT (code) DO NOTHING;

-- POSH: super_admin role only by seed; grant committee members explicitly.
INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('posh.view', 'posh.manage')
WHERE r.tenant_id IS NULL AND r.name = 'super_admin'
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code = 'documents.view'
WHERE r.tenant_id IS NULL AND r.name IN ('employee', 'manager')
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('documents.view', 'documents.manage', 'ai.use')
WHERE r.tenant_id IS NULL AND r.name IN ('tenant_admin', 'hr_manager', 'super_admin')
ON CONFLICT DO NOTHING;
