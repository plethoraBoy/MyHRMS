-- School Health permission codes and role-permission seed data
-- Permission codes mirror packages/shared/src/permissions.ts school.* entries

INSERT INTO auth.permissions (code, description) VALUES
    ('school.dashboard.view', 'View School Health dashboard'),
    ('school.institutions.view', 'View institutions'),
    ('school.institutions.create', 'Create institutions'),
    ('school.institutions.update', 'Update institutions'),
    ('school.institutions.archive', 'Archive institutions'),
    ('school.academic_years.view', 'View academic years'),
    ('school.academic_years.manage', 'Manage academic years'),
    ('school.academic_structure.view', 'View classes and sections'),
    ('school.academic_structure.manage', 'Manage classes and sections'),
    ('school.students.view', 'View students'),
    ('school.students.create', 'Create students'),
    ('school.students.update', 'Update students'),
    ('school.students.archive', 'Archive students'),
    ('school.students.import', 'Import students'),
    ('school.health_camps.view', 'View health camps'),
    ('school.health_camps.manage', 'Manage health camps'),
    ('school.assessments.view', 'View health assessments'),
    ('school.assessments.manage', 'Manage health assessments'),
    ('school.health_records.view', 'View student health records'),
    ('school.health_records.manage', 'Manage student health records'),
    ('school.op_cases.view', 'View OP cases'),
    ('school.op_cases.manage', 'Manage OP cases'),
    ('school.complaints.view', 'View complaint categories'),
    ('school.complaints.manage', 'Manage complaint categories'),
    ('school.medicines.view', 'View medicines'),
    ('school.medicines.manage', 'Manage medicines'),
    ('school.stock.view', 'View stock'),
    ('school.stock.manage', 'Manage stock operations'),
    ('school.reports.view', 'View reports'),
    ('school.reports.export', 'Export reports'),
    ('school.users.manage', 'Manage school users'),
    ('school.roles.manage', 'Manage school roles'),
    ('school.permissions.manage', 'Manage school permissions'),
    ('school.audit.view', 'View school audit logs'),
    ('school.settings.manage', 'Manage school settings')
ON CONFLICT (code) DO NOTHING;

-- School Administrator role: all school.* permissions
INSERT INTO auth.roles (tenant_id, name) VALUES
    (NULL, 'school_administrator')
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code
FROM auth.roles r CROSS JOIN auth.permissions p
WHERE r.tenant_id IS NULL AND r.name = 'school_administrator'
  AND p.code LIKE 'school.%'
ON CONFLICT DO NOTHING;

-- Institution Administrator role
INSERT INTO auth.roles (tenant_id, name) VALUES
    (NULL, 'institution_administrator')
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN (
    'school.dashboard.view',
    'school.institutions.view', 'school.institutions.update',
    'school.academic_years.view', 'school.academic_years.manage',
    'school.academic_structure.view', 'school.academic_structure.manage',
    'school.students.view', 'school.students.create', 'school.students.update', 'school.students.archive',
    'school.health_camps.view', 'school.health_camps.manage',
    'school.assessments.view', 'school.assessments.manage',
    'school.health_records.view',
    'school.op_cases.view', 'school.op_cases.manage',
    'school.complaints.view', 'school.complaints.manage',
    'school.medicines.view', 'school.medicines.manage',
    'school.stock.view', 'school.stock.manage',
    'school.reports.view', 'school.reports.export',
    'school.audit.view', 'school.settings.manage'
  )
WHERE r.tenant_id IS NULL AND r.name = 'institution_administrator'
ON CONFLICT DO NOTHING;

-- School Doctor role
INSERT INTO auth.roles (tenant_id, name) VALUES
    (NULL, 'school_doctor')
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN (
    'school.dashboard.view',
    'school.students.view',
    'school.health_camps.view',
    'school.assessments.view', 'school.assessments.manage',
    'school.health_records.view', 'school.health_records.manage',
    'school.op_cases.view', 'school.op_cases.manage',
    'school.complaints.view',
    'school.medicines.view',
    'school.stock.view'
  )
WHERE r.tenant_id IS NULL AND r.name = 'school_doctor'
ON CONFLICT DO NOTHING;

-- School Nurse role
INSERT INTO auth.roles (tenant_id, name) VALUES
    (NULL, 'school_nurse')
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN (
    'school.dashboard.view',
    'school.students.view',
    'school.health_camps.view',
    'school.assessments.view', 'school.assessments.manage',
    'school.health_records.view',
    'school.op_cases.view', 'school.op_cases.manage',
    'school.complaints.view',
    'school.medicines.view',
    'school.stock.view', 'school.stock.manage'
  )
WHERE r.tenant_id IS NULL AND r.name = 'school_nurse'
ON CONFLICT DO NOTHING;

-- Pharmacy Manager role
INSERT INTO auth.roles (tenant_id, name) VALUES
    (NULL, 'pharmacy_manager')
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN (
    'school.dashboard.view',
    'school.medicines.view', 'school.medicines.manage',
    'school.stock.view', 'school.stock.manage',
    'school.reports.view', 'school.reports.export'
  )
WHERE r.tenant_id IS NULL AND r.name = 'pharmacy_manager'
ON CONFLICT DO NOTHING;

-- Pharmacy Operator role
INSERT INTO auth.roles (tenant_id, name) VALUES
    (NULL, 'pharmacy_operator')
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN (
    'school.dashboard.view',
    'school.medicines.view',
    'school.stock.view', 'school.stock.manage'
  )
WHERE r.tenant_id IS NULL AND r.name = 'pharmacy_operator'
ON CONFLICT DO NOTHING;

-- Reporting Analyst role
INSERT INTO auth.roles (tenant_id, name) VALUES
    (NULL, 'reporting_analyst')
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN (
    'school.dashboard.view',
    'school.reports.view', 'school.reports.export'
  )
WHERE r.tenant_id IS NULL AND r.name = 'reporting_analyst'
ON CONFLICT DO NOTHING;

-- Health Camp Coordinator role
INSERT INTO auth.roles (tenant_id, name) VALUES
    (NULL, 'health_camp_coordinator')
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN (
    'school.dashboard.view',
    'school.students.view',
    'school.health_camps.view', 'school.health_camps.manage',
    'school.assessments.view'
  )
WHERE r.tenant_id IS NULL AND r.name = 'health_camp_coordinator'
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------- module activation
-- Register School Health as a product module and enable it for the dorcas tenant
-- only (initial delivery target). Other tenants must be explicitly enabled by a
-- platform administrator; nothing here enables it globally.
INSERT INTO shared.product_modules (code, name, description, version, enabled, lifecycle, category, frontend_route, backend_service, api_namespace, db_ownership)
VALUES (
    'school_health',
    'School Health',
    'Institutions, students, health camps, assessments, OP cases, pharmacy stock and reports.',
    '1.0.0',
    true,
    'published',
    'Health',
    '/my-work/dashboard',
    'school-health',
    '/api/v1/schools',
    'tenant'
)
ON CONFLICT (code) DO UPDATE SET
    name = EXCLUDED.name,
    description = EXCLUDED.description,
    version = EXCLUDED.version,
    enabled = EXCLUDED.enabled,
    lifecycle = EXCLUDED.lifecycle,
    category = EXCLUDED.category,
    frontend_route = EXCLUDED.frontend_route,
    backend_service = EXCLUDED.backend_service,
    api_namespace = EXCLUDED.api_namespace,
    db_ownership = EXCLUDED.db_ownership;

-- Enable School Health for the dorcas tenant only. dorcas tenant id is resolved
-- by slug; we insert by slug lookup so the seed is idempotent and robust.
INSERT INTO shared.tenant_module_assignments (tenant_id, module_code, enabled, limits, updated_at)
SELECT t.id, 'school_health', true, '{}'::jsonb, now()
FROM org.tenants t
WHERE t.slug = 'dorcas'
ON CONFLICT (tenant_id, module_code) DO UPDATE SET
    enabled = EXCLUDED.enabled,
    limits = EXCLUDED.limits,
    updated_at = EXCLUDED.updated_at;

-- Record activation in platform audit log.
INSERT INTO shared.platform_audit_logs (actor_id, action, target_type, target_id, metadata)
SELECT NULL, 'platform.module.activated', 'organisation', t.id,
       jsonb_build_object('module', 'school_health', 'tenant_slug', 'dorcas', 'enabled', true)
FROM org.tenants t
WHERE t.slug = 'dorcas'
ON CONFLICT DO NOTHING;
