-- HR service desk schema. Owns servicedesk.*; references employees/users by id only.

CREATE SCHEMA IF NOT EXISTS servicedesk;

CREATE TABLE servicedesk.categories (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL,
    name        text NOT NULL,
    description text NOT NULL DEFAULT '',
    is_active   boolean NOT NULL DEFAULT true,
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, name)
);

CREATE TABLE servicedesk.tickets (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id        uuid NOT NULL,
    employee_id      uuid NOT NULL,
    category_id      uuid REFERENCES servicedesk.categories(id),
    subject          text NOT NULL,
    description      text NOT NULL DEFAULT '',
    priority         text NOT NULL DEFAULT 'normal'
                     CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
    status           text NOT NULL DEFAULT 'open'
                     CHECK (status IN ('open', 'in_progress', 'resolved', 'closed', 'cancelled')),
    assignee_user_id uuid,
    resolved_at      timestamptz,
    closed_at        timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tickets_tenant_status_idx ON servicedesk.tickets (tenant_id, status, created_at DESC);
CREATE INDEX tickets_employee_idx ON servicedesk.tickets (tenant_id, employee_id, created_at DESC);
CREATE INDEX tickets_assignee_idx ON servicedesk.tickets (tenant_id, assignee_user_id, created_at DESC);

CREATE TABLE servicedesk.comments (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL,
    ticket_id      uuid NOT NULL REFERENCES servicedesk.tickets(id) ON DELETE CASCADE,
    author_user_id uuid NOT NULL,
    body           text NOT NULL,
    is_internal    boolean NOT NULL DEFAULT false,
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX comments_ticket_idx ON servicedesk.comments (tenant_id, ticket_id, created_at);

INSERT INTO auth.permissions (code, description) VALUES
    ('servicedesk.view', 'View own service desk tickets'),
    ('servicedesk.submit', 'Raise service desk tickets'),
    ('servicedesk.manage', 'Handle tickets: assign, change status, internal notes, categories')
ON CONFLICT (code) DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('servicedesk.view', 'servicedesk.submit')
WHERE r.tenant_id IS NULL AND r.name = 'employee'
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('servicedesk.view', 'servicedesk.submit')
WHERE r.tenant_id IS NULL AND r.name = 'manager'
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('servicedesk.view', 'servicedesk.submit', 'servicedesk.manage')
WHERE r.tenant_id IS NULL AND r.name IN ('tenant_admin', 'hr_manager', 'hr_executive')
ON CONFLICT DO NOTHING;
