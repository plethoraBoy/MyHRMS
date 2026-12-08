-- Enterprise HRMS initial schema.
-- Each domain owns its schema. Tenant id is explicit on every tenant-owned row;
-- application queries always filter by the tenant from the signed token.

CREATE SCHEMA IF NOT EXISTS shared;
CREATE SCHEMA IF NOT EXISTS org;
CREATE SCHEMA IF NOT EXISTS auth;
CREATE SCHEMA IF NOT EXISTS emp;
CREATE SCHEMA IF NOT EXISTS leave;

-- ---------------------------------------------------------------- organization
CREATE TABLE org.tenants (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name        text NOT NULL,
    slug        text NOT NULL UNIQUE,
    status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE org.companies (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    uuid NOT NULL REFERENCES org.tenants(id),
    name         text NOT NULL,
    country_code char(2) NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX companies_tenant_idx ON org.companies (tenant_id);

CREATE TABLE org.departments (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    company_id     uuid NOT NULL REFERENCES org.companies(id),
    parent_id      uuid REFERENCES org.departments(id),
    name           text NOT NULL,
    code           text NOT NULL,
    effective_from date NOT NULL DEFAULT current_date,
    effective_to   date,
    created_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, company_id, code),
    CHECK (effective_to IS NULL OR effective_to >= effective_from)
);
CREATE INDEX departments_tenant_company_idx ON org.departments (tenant_id, company_id);

-- ------------------------------------------------------------------ identity
CREATE TABLE auth.roles (
    id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid REFERENCES org.tenants(id), -- NULL = platform role
    name      text NOT NULL,
    UNIQUE (tenant_id, name)
);

CREATE TABLE auth.permissions (
    code        text PRIMARY KEY,
    description text NOT NULL DEFAULT ''
);

CREATE TABLE auth.users (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    email          text NOT NULL,
    full_name      text NOT NULL,
    password_hash  text NOT NULL,
    status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
    failed_attempts integer NOT NULL DEFAULT 0,
    locked_until   timestamptz,
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_tenant_email_idx ON auth.users (tenant_id, lower(email));

CREATE TABLE auth.user_roles (
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    role_id uuid NOT NULL REFERENCES auth.roles(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, role_id)
);

CREATE TABLE auth.role_permissions (
    role_id         uuid NOT NULL REFERENCES auth.roles(id) ON DELETE CASCADE,
    permission_code text NOT NULL REFERENCES auth.permissions(code) ON DELETE CASCADE,
    PRIMARY KEY (role_id, permission_code)
);

-- ------------------------------------------------------------------ employees
CREATE TABLE emp.employees (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         uuid NOT NULL REFERENCES org.tenants(id),
    user_id           uuid UNIQUE REFERENCES auth.users(id),
    employee_number   text NOT NULL,
    first_name        text NOT NULL,
    middle_name       text,
    last_name         text NOT NULL,
    date_of_birth     date,
    joining_date      date NOT NULL,
    employment_type   text NOT NULL DEFAULT 'full_time',
    status            text NOT NULL DEFAULT 'active'
                      CHECK (status IN ('active', 'probation', 'suspended', 'terminated')),
    designation       text NOT NULL,
    company_id        uuid NOT NULL REFERENCES org.companies(id),
    department_id     uuid REFERENCES org.departments(id),
    manager_id        uuid REFERENCES emp.employees(id),
    created_at        timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, employee_number)
);
CREATE INDEX employees_tenant_status_idx ON emp.employees (tenant_id, status);
CREATE INDEX employees_tenant_manager_idx ON emp.employees (tenant_id, manager_id);

CREATE TABLE emp.employment_history (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    employee_id    uuid NOT NULL REFERENCES emp.employees(id),
    change_type    text NOT NULL,
    snapshot       jsonb NOT NULL,
    effective_from date NOT NULL DEFAULT current_date,
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX employment_history_employee_idx ON emp.employment_history (tenant_id, employee_id, effective_from DESC);

-- ---------------------------------------------------------------------- leave
CREATE TABLE leave.leave_types (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id          uuid REFERENCES org.tenants(id), -- NULL = platform default
    code               text NOT NULL,
    name               text NOT NULL,
    accrual_per_year   numeric(6,2) NOT NULL DEFAULT 0,
    max_days           numeric(6,2),
    requires_approval  boolean NOT NULL DEFAULT true,
    UNIQUE (tenant_id, code)
);

CREATE TABLE leave.leave_balances (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     uuid NOT NULL REFERENCES org.tenants(id),
    employee_id   uuid NOT NULL REFERENCES emp.employees(id),
    leave_type_id uuid NOT NULL REFERENCES leave.leave_types(id),
    year          integer NOT NULL,
    balance_days  numeric(6,2) NOT NULL DEFAULT 0 CHECK (balance_days >= 0),
    UNIQUE (tenant_id, employee_id, leave_type_id, year)
);

CREATE TABLE leave.leave_requests (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     uuid NOT NULL REFERENCES org.tenants(id),
    employee_id   uuid NOT NULL REFERENCES emp.employees(id),
    leave_type_id uuid NOT NULL REFERENCES leave.leave_types(id),
    start_date    date NOT NULL,
    end_date      date NOT NULL,
    days          numeric(6,2) NOT NULL CHECK (days > 0),
    reason        text NOT NULL,
    status        text NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
    requested_by  uuid NOT NULL REFERENCES auth.users(id),
    decided_by    uuid REFERENCES auth.users(id),
    decided_at    timestamptz,
    decision_note text,
    created_at    timestamptz NOT NULL DEFAULT now(),
    CHECK (end_date >= start_date)
);
CREATE INDEX leave_requests_employee_dates_idx
    ON leave.leave_requests (tenant_id, employee_id, start_date, end_date);
CREATE INDEX leave_requests_status_idx ON leave.leave_requests (tenant_id, status);

CREATE TABLE leave.approval_actions (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       uuid NOT NULL REFERENCES org.tenants(id),
    request_id      uuid NOT NULL REFERENCES leave.leave_requests(id),
    actor_id        uuid NOT NULL REFERENCES auth.users(id),
    action          text NOT NULL,
    previous_status text NOT NULL,
    new_status      text NOT NULL,
    comment         text,
    created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX approval_actions_request_idx ON leave.approval_actions (tenant_id, request_id);

-- -------------------------------------------------------------------- shared
CREATE TABLE shared.outbox_events (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL,
    aggregate_type text NOT NULL,
    aggregate_id   uuid NOT NULL,
    event_type     text NOT NULL,
    payload        jsonb NOT NULL,
    status         text NOT NULL DEFAULT 'pending',
    created_at     timestamptz NOT NULL DEFAULT now(),
    published_at   timestamptz
);
CREATE INDEX outbox_pending_idx ON shared.outbox_events (status, created_at);

CREATE TABLE shared.audit_logs (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL,
    actor_id    uuid,
    action      text NOT NULL,
    entity_type text NOT NULL,
    entity_id   uuid,
    metadata    jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_tenant_created_idx ON shared.audit_logs (tenant_id, created_at DESC);

CREATE TABLE shared.idempotency_keys (
    tenant_id  uuid NOT NULL,
    scope      text NOT NULL,
    key        text NOT NULL,
    response   jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, scope, key)
);

-- ---------------------------------------------------------------------- seed
INSERT INTO auth.permissions (code, description) VALUES
    ('*', 'Platform superuser'),
    ('employee.view', 'View employees'),
    ('employee.create', 'Create employees'),
    ('employee.update', 'Update employees'),
    ('employee.status.manage', 'Activate, suspend, terminate employees'),
    ('organization.manage', 'Manage companies and departments'),
    ('leave.apply', 'Apply for leave'),
    ('leave.view', 'View leave applications'),
    ('leave.approve', 'Approve or reject leave'),
    ('audit.view', 'View audit logs'),
    ('reports.export', 'Export reports')
ON CONFLICT (code) DO NOTHING;

INSERT INTO auth.roles (tenant_id, name) VALUES
    (NULL, 'super_admin'), (NULL, 'tenant_admin'), (NULL, 'hr_manager'),
    (NULL, 'manager'), (NULL, 'employee'), (NULL, 'auditor')
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r CROSS JOIN auth.permissions p
WHERE r.tenant_id IS NULL AND r.name = 'super_admin'
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('employee.view','employee.create','employee.update','employee.status.manage',
                'organization.manage','leave.apply','leave.view','leave.approve','audit.view','reports.export')
WHERE r.tenant_id IS NULL AND r.name IN ('tenant_admin','hr_manager')
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('employee.view','leave.apply','leave.view','leave.approve')
WHERE r.tenant_id IS NULL AND r.name = 'manager'
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('employee.view','leave.apply','leave.view')
WHERE r.tenant_id IS NULL AND r.name = 'employee'
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p ON p.code = 'audit.view'
WHERE r.tenant_id IS NULL AND r.name = 'auditor'
ON CONFLICT DO NOTHING;

INSERT INTO leave.leave_types (tenant_id, code, name, accrual_per_year, requires_approval) VALUES
    (NULL, 'annual', 'Annual leave', 18.00, true),
    (NULL, 'casual', 'Casual leave', 12.00, true),
    (NULL, 'sick', 'Sick leave', 10.00, true),
    (NULL, 'unpaid', 'Unpaid leave', 0.00, true)
ON CONFLICT DO NOTHING;
