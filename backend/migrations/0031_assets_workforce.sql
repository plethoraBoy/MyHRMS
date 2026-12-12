-- Asset & IT inventory, workforce planning (positions/budgets) and
-- contractor/contingent workforce engagements. Tenant-owned: these tables
-- exist in each tenant's dedicated database.

CREATE TABLE IF NOT EXISTS org.assets (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    asset_tag     text NOT NULL,
    name          text NOT NULL,
    category      text NOT NULL DEFAULT 'equipment'
                  CHECK (category IN ('laptop','desktop','monitor','phone','tablet','network','peripheral','furniture','vehicle','other')),
    serial_number text,
    purchase_date date,
    purchase_cost numeric(19,4) CHECK (purchase_cost IS NULL OR purchase_cost >= 0),
    currency      text NOT NULL DEFAULT 'INR',
    status        text NOT NULL DEFAULT 'available'
                  CHECK (status IN ('available','assigned','maintenance','retired')),
    condition     text NOT NULL DEFAULT 'good',
    notes         text NOT NULL DEFAULT '',
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, asset_tag)
);
CREATE INDEX IF NOT EXISTS assets_tenant_status_idx ON org.assets (tenant_id, status);

CREATE TABLE IF NOT EXISTS org.asset_assignments (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    asset_id     uuid NOT NULL REFERENCES org.assets(id) ON DELETE CASCADE,
    employee_id  uuid NOT NULL REFERENCES emp.employees(id) ON DELETE CASCADE,
    notes        text NOT NULL DEFAULT '',
    assigned_at  timestamptz NOT NULL DEFAULT now(),
    returned_at  timestamptz,
    returned_by  uuid
);
CREATE INDEX IF NOT EXISTS asset_assignments_asset_idx ON org.asset_assignments (asset_id, assigned_at DESC);
CREATE INDEX IF NOT EXISTS asset_assignments_employee_idx ON org.asset_assignments (employee_id, assigned_at DESC);

CREATE TABLE IF NOT EXISTS org.positions (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id        uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    company_id       uuid NOT NULL REFERENCES org.companies(id) ON DELETE CASCADE,
    department_id    uuid REFERENCES org.departments(id) ON DELETE SET NULL,
    title            text NOT NULL,
    level            text NOT NULL DEFAULT '',
    headcount_planned integer NOT NULL DEFAULT 0 CHECK (headcount_planned >= 0),
    annual_budget    numeric(19,4) CHECK (annual_budget IS NULL OR annual_budget >= 0),
    currency         text NOT NULL DEFAULT 'INR',
    status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active','frozen','closed')),
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS positions_tenant_company_idx ON org.positions (tenant_id, company_id);

CREATE TABLE IF NOT EXISTS org.contractor_engagements (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    company_id      uuid NOT NULL REFERENCES org.companies(id) ON DELETE CASCADE,
    vendor_name     text NOT NULL,
    worker_name     text NOT NULL,
    role_title      text NOT NULL,
    manager_employee_id uuid REFERENCES emp.employees(id) ON DELETE SET NULL,
    start_date      date NOT NULL,
    end_date        date NOT NULL CHECK (end_date >= start_date),
    daily_rate      numeric(19,4) NOT NULL CHECK (daily_rate >= 0),
    currency        text NOT NULL DEFAULT 'INR',
    status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active','ended','cancelled')),
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS contractor_engagements_tenant_idx ON org.contractor_engagements (tenant_id, status);

-- Permissions and role grants for these modules.
INSERT INTO auth.permissions (code, description) VALUES
    ('asset.view', 'View asset register and assignments'),
    ('asset.manage', 'Register, assign and retire assets'),
    ('workforce.view', 'View workforce plans, positions and contractor engagements'),
    ('workforce.manage', 'Manage workforce plans and contractor engagements')
ON CONFLICT (code) DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('asset.view', 'workforce.view')
WHERE r.tenant_id IS NULL AND r.name = 'manager'
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('asset.view', 'asset.manage', 'workforce.view', 'workforce.manage')
WHERE r.tenant_id IS NULL AND r.name IN ('tenant_admin', 'hr_manager', 'super_admin')
ON CONFLICT DO NOTHING;
