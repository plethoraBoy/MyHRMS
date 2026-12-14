-- Leave holidays, carry-forward configuration, and the permissions that
-- govern holiday maintenance and HR balance adjustments.

CREATE TABLE IF NOT EXISTS leave.holidays (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    holiday_date  date NOT NULL,
    name          text NOT NULL,
    country_code  char(2),
    created_at    timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, holiday_date)
);
CREATE INDEX IF NOT EXISTS holidays_tenant_date_idx ON leave.holidays (tenant_id, holiday_date);

-- NULL means no carry-forward; a value caps how many unused days roll into
-- the next year's opening balance.
ALTER TABLE leave.leave_types
    ADD COLUMN IF NOT EXISTS carry_forward_max_days numeric(6,2)
        CHECK (carry_forward_max_days IS NULL OR carry_forward_max_days >= 0);

INSERT INTO auth.permissions (code, description) VALUES
    ('leave.holidays.manage', 'Create and delete tenant holidays'),
    ('leave.balance.adjust', 'HR adjustments to leave balances')
ON CONFLICT (code) DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('leave.holidays.manage', 'leave.balance.adjust')
WHERE r.tenant_id IS NULL AND r.name IN ('tenant_admin', 'hr_manager', 'super_admin')
ON CONFLICT DO NOTHING;
