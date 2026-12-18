-- Year-end leave expiry (roadmap P1 item 7).
--
-- Once year Y starts, the previous year's (Y-1) unused balances are expired
-- down to what the carry-forward policy will actually carry: a leave type
-- with carry_forward_max_days keeps at most that many days in its Y-1 row,
-- and a type without one loses the whole Y-1 remainder. The current year's
-- row is never touched and a balance can never go negative.
--
-- leave.expiry_runs is the idempotency ledger: one row per tenant and
-- expired year, claimed in the same transaction as the balance updates, so
-- a retried or concurrent run expires a year at most once. This mirrors
-- leave.accrual_runs (0071) instead of widening its unique period key with a
-- kind column, which keeps the accrual ledger untouched.

CREATE TABLE IF NOT EXISTS leave.expiry_runs (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id        uuid NOT NULL REFERENCES org.tenants (id) ON DELETE CASCADE,
    expired_year     integer NOT NULL CHECK (expired_year BETWEEN 2000 AND 2100),
    balances_expired integer NOT NULL DEFAULT 0,
    days_expired     numeric(10,2) NOT NULL DEFAULT 0,
    run_by           uuid,
    created_at       timestamp with time zone NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, expired_year)
);

CREATE INDEX IF NOT EXISTS expiry_runs_tenant_idx
    ON leave.expiry_runs (tenant_id, expired_year DESC);
