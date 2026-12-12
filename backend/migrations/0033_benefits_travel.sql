-- Benefits administration (payroll-owned) and travel requests (expense-owned).
-- Tenant-owned tables in each tenant's dedicated database.

CREATE TABLE IF NOT EXISTS payroll.benefit_plans (
    id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id               uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    name                    text NOT NULL,
    plan_type               text NOT NULL DEFAULT 'insurance'
                            CHECK (plan_type IN ('insurance','retirement','health','wellness','allowance','other')),
    currency                text NOT NULL DEFAULT 'INR',
    monthly_employer_cost   numeric(19,4) NOT NULL CHECK (monthly_employer_cost >= 0),
    monthly_employee_cost   numeric(19,4) NOT NULL DEFAULT 0 CHECK (monthly_employee_cost >= 0),
    is_active               boolean NOT NULL DEFAULT true,
    created_at              timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, name)
);

CREATE TABLE IF NOT EXISTS payroll.benefit_enrollments (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    plan_id     uuid NOT NULL REFERENCES payroll.benefit_plans(id) ON DELETE CASCADE,
    employee_id uuid NOT NULL REFERENCES emp.employees(id) ON DELETE CASCADE,
    status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled')),
    enrolled_on date NOT NULL DEFAULT CURRENT_DATE,
    ended_on    date,
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, plan_id, employee_id)
);
CREATE INDEX IF NOT EXISTS benefit_enrollments_employee_idx ON payroll.benefit_enrollments (employee_id, status);

CREATE TABLE IF NOT EXISTS expense.travel_requests (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    employee_id    uuid NOT NULL REFERENCES emp.employees(id) ON DELETE CASCADE,
    purpose        text NOT NULL,
    destination    text NOT NULL,
    travel_start   date NOT NULL,
    travel_end     date NOT NULL CHECK (travel_end >= travel_start),
    estimated_cost numeric(19,4) NOT NULL CHECK (estimated_cost >= 0),
    actual_cost    numeric(19,4) CHECK (actual_cost IS NULL OR actual_cost >= 0),
    currency       text NOT NULL DEFAULT 'INR',
    status         text NOT NULL DEFAULT 'draft'
                   CHECK (status IN ('draft','submitted','approved','rejected','completed','cancelled')),
    decision_note  text NOT NULL DEFAULT '',
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS travel_requests_tenant_idx ON expense.travel_requests (tenant_id, status);

-- Permissions and role grants.
INSERT INTO auth.permissions (code, description) VALUES
    ('benefits.view', 'View benefit plans and enrollments'),
    ('benefits.manage', 'Manage benefit plans and enrollments')
ON CONFLICT (code) DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code = 'benefits.view'
WHERE r.tenant_id IS NULL AND r.name IN ('employee', 'manager')
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('benefits.view', 'benefits.manage')
WHERE r.tenant_id IS NULL AND r.name IN ('tenant_admin', 'hr_manager', 'super_admin')
ON CONFLICT DO NOTHING;
