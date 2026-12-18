-- Leave encashment: HR records that N days of a balance were paid out, and the
-- balance is debited in the same transaction. The idempotency key makes a
-- retried payout a replay of the recorded response instead of a second debit.
--
-- The permission that governs it, leave.balance.adjust, already exists
-- (0052_leave_holidays_accrual.sql); this migration adds no new permission.

CREATE TABLE IF NOT EXISTS leave.encashments (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         uuid NOT NULL REFERENCES org.tenants (id) ON DELETE CASCADE,
    employee_id       uuid NOT NULL REFERENCES emp.employees (id),
    leave_type_id     uuid NOT NULL REFERENCES leave.leave_types (id),
    year              integer NOT NULL CHECK (year BETWEEN 2000 AND 2100),
    days              numeric(6,2) NOT NULL CHECK (days > 0),
    amount_per_day    numeric(14,2) CHECK (amount_per_day IS NULL OR amount_per_day >= 0),
    amount            numeric(14,2) CHECK (amount IS NULL OR amount >= 0),
    payroll_reference text,
    notes             text,
    encashed_by       uuid,
    idempotency_key   text NOT NULL,
    created_at        timestamp with time zone NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS encashments_tenant_employee_year_idx
    ON leave.encashments (tenant_id, employee_id, year);
