-- Monthly leave accrual (enterprise HR depth).
--
-- leave_types.accrual_days_per_month configures a monthly credit per employee
-- for a leave type; NULL keeps the legacy annual opening-balance behaviour.
-- leave.accrual_runs is the idempotency ledger: one row per tenant and period,
-- so a retried or concurrent run can never credit the same month twice.

ALTER TABLE leave.leave_types
    ADD COLUMN IF NOT EXISTS accrual_days_per_month numeric(6,2);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'leave_types_accrual_days_per_month_check'
    ) THEN
        ALTER TABLE leave.leave_types
            ADD CONSTRAINT leave_types_accrual_days_per_month_check
            CHECK (accrual_days_per_month IS NULL OR accrual_days_per_month >= 0);
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS leave.accrual_runs (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id          uuid NOT NULL REFERENCES org.tenants (id) ON DELETE CASCADE,
    period_year        integer NOT NULL CHECK (period_year BETWEEN 2000 AND 2100),
    period_month       integer NOT NULL CHECK (period_month BETWEEN 1 AND 12),
    employees_credited integer NOT NULL DEFAULT 0,
    days_credited      numeric(10,2) NOT NULL DEFAULT 0,
    run_by             uuid,
    created_at         timestamp with time zone NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, period_year, period_month)
);

CREATE INDEX IF NOT EXISTS accrual_runs_tenant_idx
    ON leave.accrual_runs (tenant_id, period_year DESC, period_month DESC);

INSERT INTO auth.permissions (code, description)
VALUES ('leave.accrual.run', 'Run monthly leave accrual')
ON CONFLICT (code) DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code = 'leave.accrual.run'
WHERE r.tenant_id IS NULL AND r.name IN ('tenant_admin', 'hr_manager', 'super_admin')
ON CONFLICT DO NOTHING;
