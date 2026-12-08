-- Per-user extra permissions on top of role defaults, plus the access-management
-- permission itself. Existing JWTs keep their claims; changes apply at next login.

CREATE TABLE auth.user_permissions (
    user_id         uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    permission_code text NOT NULL REFERENCES auth.permissions(code) ON DELETE CASCADE,
    granted_by      uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, permission_code)
);

INSERT INTO auth.permissions (code, description) VALUES
    ('auth.access.manage', 'Manage user roles and grant extra permissions')
ON CONFLICT (code) DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, 'auth.access.manage' FROM auth.roles r
WHERE r.tenant_id IS NULL AND r.name IN ('super_admin', 'tenant_admin')
ON CONFLICT DO NOTHING;
