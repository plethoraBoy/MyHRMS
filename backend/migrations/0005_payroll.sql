-- Payroll service schema. Owns payroll.*; references employees/users by id only.
-- All money is NUMERIC (never floating point).

CREATE SCHEMA IF NOT EXISTS payroll;

CREATE TABLE payroll.salary_components (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL,
    code           text NOT NULL,
    name           text NOT NULL,
    kind           text NOT NULL CHECK (kind IN ('earning', 'deduction')),
    calc_type      text NOT NULL CHECK (calc_type IN ('fixed', 'percent_of_basic')),
    amount         numeric(14,2) CHECK (amount IS NULL OR amount >= 0),
    percent        numeric(6,3) CHECK (percent IS NULL OR (percent >= 0 AND percent <= 100)),
    taxable        boolean NOT NULL DEFAULT true,
    effective_from date NOT NULL DEFAULT current_date,
    effective_to   date,
    is_active      boolean NOT NULL DEFAULT true,
    created_at     timestamptz NOT NULL DEFAULT now(),
    CHECK (effective_to IS NULL OR effective_to >= effective_from),
    CHECK (calc_type <> 'percent_of_basic' OR percent IS NOT NULL),
    CHECK (calc_type <> 'fixed' OR amount IS NOT NULL),
    UNIQUE (tenant_id, code, effective_from)
);
CREATE INDEX salary_components_tenant_idx ON payroll.salary_components (tenant_id, is_active);

CREATE TABLE payroll.employee_salaries (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL,
    employee_id    uuid NOT NULL,
    basic_amount   numeric(14,2) NOT NULL CHECK (basic_amount > 0),
    currency       char(3) NOT NULL DEFAULT 'INR',
    effective_from date NOT NULL,
    effective_to   date,
    created_by     uuid NOT NULL,
    created_at     timestamptz NOT NULL DEFAULT now(),
    CHECK (effective_to IS NULL OR effective_to >= effective_from)
);
CREATE INDEX employee_salaries_employee_idx
    ON payroll.employee_salaries (tenant_id, employee_id, effective_from DESC);

CREATE TABLE payroll.periods (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  uuid NOT NULL,
    year       integer NOT NULL CHECK (year BETWEEN 2000 AND 2100),
    month      integer NOT NULL CHECK (month BETWEEN 1 AND 12),
    status     text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'locked')),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, year, month)
);

CREATE TABLE payroll.runs (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id        uuid NOT NULL,
    period_id        uuid NOT NULL REFERENCES payroll.periods(id),
    status           text NOT NULL DEFAULT 'draft'
                     CHECK (status IN ('draft', 'processed', 'approved', 'finalized', 'reversed')),
    totals_earnings  numeric(16,2) NOT NULL DEFAULT 0,
    totals_deductions numeric(16,2) NOT NULL DEFAULT 0,
    totals_net       numeric(16,2) NOT NULL DEFAULT 0,
    processed_by     uuid,
    processed_at     timestamptz,
    approved_by      uuid,
    approved_at      timestamptz,
    finalized_by     uuid,
    finalized_at     timestamptz,
    reversal_of      uuid REFERENCES payroll.runs(id),
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now()
);
-- One live run per period; reversed runs stay for history.
CREATE UNIQUE INDEX runs_live_per_period_idx
    ON payroll.runs (tenant_id, period_id)
    WHERE status <> 'reversed';

CREATE TABLE payroll.items (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL,
    run_id         uuid NOT NULL REFERENCES payroll.runs(id) ON DELETE CASCADE,
    employee_id    uuid NOT NULL,
    component_code text NOT NULL,
    component_name text NOT NULL,
    kind           text NOT NULL CHECK (kind IN ('earning', 'deduction')),
    amount         numeric(14,2) NOT NULL,
    created_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (run_id, employee_id, component_code)
);
CREATE INDEX items_run_idx ON payroll.items (tenant_id, run_id);

CREATE TABLE payroll.payslips (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     uuid NOT NULL,
    run_id        uuid NOT NULL REFERENCES payroll.runs(id),
    employee_id   uuid NOT NULL,
    period_year   integer NOT NULL,
    period_month  integer NOT NULL,
    gross         numeric(14,2) NOT NULL,
    deductions    numeric(14,2) NOT NULL,
    net           numeric(14,2) NOT NULL,
    currency      char(3) NOT NULL,
    generated_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (run_id, employee_id)
);
CREATE INDEX payslips_employee_idx ON payroll.payslips (tenant_id, employee_id, period_year DESC, period_month DESC);

-- Effective-dated statutory configuration. Values only: no rate is hardcoded in code.
CREATE TABLE payroll.statutory_settings (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL,
    country_code   char(2) NOT NULL,
    key            text NOT NULL,
    value          numeric(14,4) NOT NULL,
    effective_from date NOT NULL,
    effective_to   date,
    created_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, country_code, key, effective_from)
);

INSERT INTO auth.permissions (code, description) VALUES
    ('payroll.view', 'View own payslips'),
    ('payroll.manage', 'Manage salary components and employee salaries'),
    ('payroll.process', 'Process payroll runs'),
    ('payroll.approve', 'Approve and finalize payroll runs'),
    ('payroll.settings', 'Manage statutory payroll settings')
ON CONFLICT (code) DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('payroll.view')
WHERE r.tenant_id IS NULL AND r.name IN ('employee', 'manager')
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('payroll.view', 'payroll.manage', 'payroll.process', 'payroll.approve', 'payroll.settings')
WHERE r.tenant_id IS NULL AND r.name IN ('tenant_admin', 'hr_manager')
ON CONFLICT DO NOTHING;
