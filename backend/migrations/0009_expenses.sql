-- Expense management schema. Owns expense.*; references employees/users by id only.

CREATE SCHEMA IF NOT EXISTS expense;

CREATE TABLE expense.categories (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           uuid NOT NULL,
    name                text NOT NULL,
    max_amount_per_item numeric(14,2) CHECK (max_amount_per_item IS NULL OR max_amount_per_item > 0),
    is_active           boolean NOT NULL DEFAULT true,
    created_at          timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, name)
);

CREATE TABLE expense.claims (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     uuid NOT NULL,
    employee_id   uuid NOT NULL,
    title         text NOT NULL,
    currency      char(3) NOT NULL DEFAULT 'INR',
    total_amount  numeric(14,2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
    status        text NOT NULL DEFAULT 'draft'
                  CHECK (status IN ('draft', 'submitted', 'approved', 'rejected', 'reimbursed', 'cancelled')),
    submitted_at  timestamptz,
    decided_by    uuid,
    decided_at    timestamptz,
    decision_note text,
    reimbursed_at timestamptz,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX claims_tenant_status_idx ON expense.claims (tenant_id, status, created_at DESC);
CREATE INDEX claims_employee_idx ON expense.claims (tenant_id, employee_id, created_at DESC);

CREATE TABLE expense.items (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    uuid NOT NULL,
    claim_id     uuid NOT NULL REFERENCES expense.claims(id) ON DELETE CASCADE,
    category_id  uuid NOT NULL REFERENCES expense.categories(id),
    expense_date date NOT NULL,
    amount       numeric(14,2) NOT NULL CHECK (amount > 0),
    description  text NOT NULL DEFAULT '',
    receipt_url  text,
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX items_claim_idx ON expense.items (tenant_id, claim_id);

INSERT INTO auth.permissions (code, description) VALUES
    ('expense.view', 'View own expense claims'),
    ('expense.submit', 'Submit expense claims'),
    ('expense.approve', 'Approve, reject or reimburse expense claims'),
    ('expense.manage', 'Manage expense categories')
ON CONFLICT (code) DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('expense.view', 'expense.submit')
WHERE r.tenant_id IS NULL AND r.name = 'employee'
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('expense.view', 'expense.submit', 'expense.approve')
WHERE r.tenant_id IS NULL AND r.name = 'manager'
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('expense.view', 'expense.submit', 'expense.approve', 'expense.manage')
WHERE r.tenant_id IS NULL AND r.name IN ('tenant_admin', 'hr_manager')
ON CONFLICT DO NOTHING;
