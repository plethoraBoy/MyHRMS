-- Billing ledger and product module registry (platform database only).
CREATE TABLE IF NOT EXISTS shared.subscription_invoices (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    plan        text NOT NULL,
    amount      numeric(12,2) NOT NULL DEFAULT 0,
    currency    text NOT NULL DEFAULT 'INR',
    status      text NOT NULL DEFAULT 'issued'
                CHECK (status IN ('draft', 'issued', 'paid', 'failed', 'void')),
    provider    text NOT NULL DEFAULT 'manual',
    reference   text,
    metadata    jsonb NOT NULL DEFAULT '{}',
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS subscription_invoices_tenant_idx
    ON shared.subscription_invoices (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS shared.product_modules (
    code        text PRIMARY KEY,
    name        text NOT NULL,
    description text NOT NULL DEFAULT '',
    version     text NOT NULL DEFAULT '1.0.0',
    enabled     boolean NOT NULL DEFAULT true,
    created_at  timestamptz NOT NULL DEFAULT now()
);
-- A parallel migration may have created these tables with an id primary key.
ALTER TABLE shared.product_modules ADD COLUMN IF NOT EXISTS version text NOT NULL DEFAULT '1.0.0';
ALTER TABLE shared.product_modules ADD COLUMN IF NOT EXISTS enabled boolean NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS shared.tenant_module_assignments (
    tenant_id  uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    module_code text NOT NULL REFERENCES shared.product_modules(code) ON DELETE CASCADE,
    enabled    boolean NOT NULL DEFAULT true,
    limits     jsonb NOT NULL DEFAULT '{}',
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, module_code)
);
ALTER TABLE shared.tenant_module_assignments ADD COLUMN IF NOT EXISTS limits jsonb NOT NULL DEFAULT '{}';

INSERT INTO shared.product_modules (code, name, description) VALUES
  ('employees', 'Employees', 'Employee directory and lifecycle'),
  ('attendance', 'Attendance', 'Clock-in/out, corrections and summaries'),
  ('leave', 'Leave', 'Leave types, balances and approvals'),
  ('payroll', 'Payroll', 'Payroll runs and payslips'),
  ('recruitment', 'Recruitment', 'Requisitions, candidates and offers'),
  ('performance', 'Performance', 'Goals, cycles and reviews'),
  ('learning', 'Learning', 'Courses and certifications'),
  ('expenses', 'Expenses', 'Expense categories and claims'),
  ('servicedesk', 'Service desk', 'HR service tickets'),
  ('onboarding', 'Onboarding', 'Onboarding and offboarding cases')
ON CONFLICT (code) DO NOTHING;
