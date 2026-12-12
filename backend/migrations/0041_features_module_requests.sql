-- Feature-level entitlement wiring + tenant module requests.
-- api_definitions.feature_code links a route family to a module_features
-- row; the entitlement middleware enforces it (parent module entitled,
-- feature active, no tenant-level disable override).

ALTER TABLE shared.api_definitions
    ADD COLUMN IF NOT EXISTS feature_code text;

INSERT INTO shared.module_features (code, module_code, name, description, status, version)
VALUES
  ('ai.assistant', 'ai_assistant', 'AI assistance', 'Policy assistant, document intelligence and the AI HR suite endpoints', 'active', '1.0.0'),
  ('reports.custom', 'reports', 'Custom reports & dashboards', 'Saved reports, dashboards and report execution over fixed presets', 'active', '1.0.0')
ON CONFLICT (code) DO NOTHING;

UPDATE shared.api_definitions SET feature_code = 'ai.assistant'
WHERE path LIKE '/api/v1/ai/%';
UPDATE shared.api_definitions SET feature_code = 'reports.custom'
WHERE path LIKE '/api/v1/reports/%' OR path LIKE '/api/v1/dashboards/%';

CREATE TABLE IF NOT EXISTS shared.module_requests (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    module_code    text NOT NULL,
    kind           text NOT NULL CHECK (kind IN ('enable','upgrade')),
    message        text NOT NULL DEFAULT '',
    status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
    requested_by_user_id uuid NOT NULL,
    decided_by_user_id uuid,
    created_at     timestamptz NOT NULL DEFAULT now(),
    decided_at     timestamptz
);
CREATE INDEX IF NOT EXISTS module_requests_tenant_idx ON shared.module_requests (tenant_id, status);
