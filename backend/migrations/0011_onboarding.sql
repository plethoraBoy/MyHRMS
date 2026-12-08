-- Onboarding / offboarding checklists. Owns onboarding.*; references employees/users by id only.

CREATE SCHEMA IF NOT EXISTS onboarding;

CREATE TABLE onboarding.templates (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  uuid NOT NULL,
    kind       text NOT NULL CHECK (kind IN ('onboarding', 'offboarding')),
    name       text NOT NULL,
    is_active  boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, kind, name)
);

CREATE TABLE onboarding.template_tasks (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL,
    template_id uuid NOT NULL REFERENCES onboarding.templates(id) ON DELETE CASCADE,
    title       text NOT NULL,
    description text NOT NULL DEFAULT '',
    -- Due date relative to the case start date; negative works for offboarding.
    offset_days integer NOT NULL DEFAULT 0,
    position    integer NOT NULL DEFAULT 0,
    is_required boolean NOT NULL DEFAULT true
);
CREATE INDEX template_tasks_template_idx ON onboarding.template_tasks (template_id, position);

CREATE TABLE onboarding.cases (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    uuid NOT NULL,
    employee_id  uuid NOT NULL,
    template_id  uuid REFERENCES onboarding.templates(id),
    kind         text NOT NULL CHECK (kind IN ('onboarding', 'offboarding')),
    status       text NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending', 'in_progress', 'completed', 'cancelled')),
    start_date   date NOT NULL,
    completed_at timestamptz,
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cases_tenant_status_idx ON onboarding.cases (tenant_id, status, start_date DESC);
CREATE INDEX cases_employee_idx ON onboarding.cases (tenant_id, employee_id, start_date DESC);

CREATE TABLE onboarding.tasks (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id        uuid NOT NULL,
    case_id          uuid NOT NULL REFERENCES onboarding.cases(id) ON DELETE CASCADE,
    title            text NOT NULL,
    description      text NOT NULL DEFAULT '',
    due_date         date,
    assignee_user_id uuid,
    status           text NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending', 'in_progress', 'done', 'skipped')),
    is_required      boolean NOT NULL DEFAULT true,
    position         integer NOT NULL DEFAULT 0,
    completed_at     timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tasks_case_idx ON onboarding.tasks (tenant_id, case_id, position);
CREATE INDEX tasks_assignee_idx ON onboarding.tasks (tenant_id, assignee_user_id) WHERE status IN ('pending', 'in_progress');

INSERT INTO auth.permissions (code, description) VALUES
    ('onboarding.view', 'View own onboarding/offboarding checklists'),
    ('onboarding.manage', 'Run onboarding/offboarding: templates, cases, task assignment')
ON CONFLICT (code) DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('onboarding.view')
WHERE r.tenant_id IS NULL AND r.name IN ('employee', 'manager')
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('onboarding.view', 'onboarding.manage')
WHERE r.tenant_id IS NULL AND r.name IN ('tenant_admin', 'hr_manager', 'super_admin')
ON CONFLICT DO NOTHING;
