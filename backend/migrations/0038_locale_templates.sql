-- Locale/timezone/currency on companies, and notification templates
-- (tenant-customisable event messages with {placeholder} rendering).
ALTER TABLE org.companies
    ADD COLUMN IF NOT EXISTS timezone text NOT NULL DEFAULT 'UTC',
    ADD COLUMN IF NOT EXISTS locale   text NOT NULL DEFAULT 'en',
    ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'INR';

CREATE TABLE IF NOT EXISTS notify.templates (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    template_key text NOT NULL,
    title       text NOT NULL,
    body        text NOT NULL,
    is_active   boolean NOT NULL DEFAULT true,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, template_key)
);

INSERT INTO auth.permissions (code, description) VALUES
    ('notification.view', 'View notification templates'),
    ('notification.manage', 'Manage notification templates')
ON CONFLICT (code) DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code = 'notification.view'
WHERE r.tenant_id IS NULL AND r.name IN ('employee', 'manager')
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('notification.view', 'notification.manage')
WHERE r.tenant_id IS NULL AND r.name IN ('tenant_admin', 'hr_manager', 'super_admin')
ON CONFLICT DO NOTHING;
