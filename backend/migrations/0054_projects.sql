-- Project and work management domain (projects service): projects, members,
-- tasks and milestones, plus the module-marketplace registration so tenant
-- entitlements can gate the APIs like every other domain.

CREATE SCHEMA IF NOT EXISTS proj;

CREATE TABLE IF NOT EXISTS proj.projects (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    code                text NOT NULL,
    name                text NOT NULL,
    description         text NOT NULL DEFAULT '',
    status              text NOT NULL DEFAULT 'planned'
                        CHECK (status IN ('planned','active','on_hold','completed','cancelled')),
    owner_employee_id   uuid REFERENCES emp.employees(id) ON DELETE SET NULL,
    start_date          date,
    end_date            date,
    budget_amount       numeric(14,2) CHECK (budget_amount IS NULL OR budget_amount >= 0),
    currency            char(3) NOT NULL DEFAULT 'INR',
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, code),
    CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date)
);
CREATE INDEX IF NOT EXISTS projects_tenant_status_idx ON proj.projects (tenant_id, status);

CREATE TABLE IF NOT EXISTS proj.project_members (
    tenant_id    uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    project_id   uuid NOT NULL REFERENCES proj.projects(id) ON DELETE CASCADE,
    employee_id  uuid NOT NULL REFERENCES emp.employees(id) ON DELETE CASCADE,
    role         text NOT NULL DEFAULT 'member',
    created_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (project_id, employee_id)
);
CREATE INDEX IF NOT EXISTS project_members_tenant_employee_idx
    ON proj.project_members (tenant_id, employee_id);

CREATE TABLE IF NOT EXISTS proj.tasks (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    project_id          uuid NOT NULL REFERENCES proj.projects(id) ON DELETE CASCADE,
    title               text NOT NULL,
    description         text NOT NULL DEFAULT '',
    status              text NOT NULL DEFAULT 'todo'
                        CHECK (status IN ('todo','in_progress','in_review','done','cancelled')),
    assignee_employee_id uuid REFERENCES emp.employees(id) ON DELETE SET NULL,
    due_date            date,
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tasks_tenant_project_status_idx
    ON proj.tasks (tenant_id, project_id, status);

CREATE TABLE IF NOT EXISTS proj.milestones (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    project_id  uuid NOT NULL REFERENCES proj.projects(id) ON DELETE CASCADE,
    title       text NOT NULL,
    due_date    date,
    done        boolean NOT NULL DEFAULT false,
    created_at  timestamptz NOT NULL DEFAULT now()
);

INSERT INTO auth.permissions (code, description) VALUES
    ('projects.view', 'View projects, tasks, members and milestones'),
    ('projects.manage', 'Create and manage projects, tasks, members and milestones')
ON CONFLICT (code) DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('projects.view', 'projects.manage')
WHERE r.tenant_id IS NULL AND r.name IN ('tenant_admin', 'hr_manager', 'super_admin')
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code = 'projects.view'
WHERE r.tenant_id IS NULL AND r.name IN ('employee', 'manager')
ON CONFLICT DO NOTHING;

-- Marketplace registration: active lifecycle so the entitlement engine can
-- admit tenants the module is assigned to (seeded for every known tenant in
-- this database; platform provisioning applies the same assignment to new
-- tenants through the plan/entitlement sync paths).
INSERT INTO shared.product_modules
    (code, name, description, version, enabled, category, module_type,
     frontend_route, backend_service, api_namespace, db_ownership,
     dependencies, permissions, lifecycle)
VALUES
    ('projects', 'Projects & Work Management',
     'Project portfolio, tasks, milestones and team assignments',
     '1.0.0', true, 'Work Management', 'domain',
     '/projects', 'projects', '/api/v1/projects', 'tenant',
     '[]'::jsonb, '["projects.view", "projects.manage"]'::jsonb, 'active')
ON CONFLICT (code) DO NOTHING;

INSERT INTO shared.tenant_module_assignments (tenant_id, module_code, enabled)
SELECT t.id, 'projects', true FROM org.tenants t
ON CONFLICT DO NOTHING;
