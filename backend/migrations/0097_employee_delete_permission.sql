-- Add explicit employee.delete permission (previously a hard-coded role-name check
-- in the employee service). Preserves prior behavior: tenant_admin may delete;
-- hr_manager may not. super_admin is granted explicitly because the 0001
-- cross-join only covered permissions that existed at that time.
INSERT INTO auth.permissions (code, description)
VALUES ('employee.delete', 'Hard-delete employee records (administrative)')
ON CONFLICT (code) DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, 'employee.delete'
FROM auth.roles r
WHERE r.tenant_id IS NULL AND r.name IN ('tenant_admin', 'super_admin')
ON CONFLICT DO NOTHING;
