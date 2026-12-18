-- Attendance shift management: per-tenant shift definitions and
-- effective-dated employee assignments. The tenant attendance policy
-- (att.policies) remains the fallback when no shift is assigned.

CREATE TABLE IF NOT EXISTS att.shifts (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id        uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    name             text NOT NULL,
    code             text NOT NULL,
    start_time       time NOT NULL,
    end_time         time NOT NULL,
    grace_minutes    integer NOT NULL DEFAULT 10 CHECK (grace_minutes >= 0),
    half_day_minutes integer NOT NULL DEFAULT 240 CHECK (half_day_minutes >= 0),
    is_active        boolean NOT NULL DEFAULT true,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, code)
);

CREATE TABLE IF NOT EXISTS att.employee_shift_assignments (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    employee_id    uuid NOT NULL,
    shift_id       uuid NOT NULL REFERENCES att.shifts(id) ON DELETE CASCADE,
    effective_from date NOT NULL,
    effective_to   date,
    created_by     uuid,
    created_at     timestamptz NOT NULL DEFAULT now(),
    CHECK (effective_to IS NULL OR effective_to >= effective_from)
);

CREATE INDEX IF NOT EXISTS employee_shift_assignments_employee_idx
    ON att.employee_shift_assignments (tenant_id, employee_id, effective_from DESC);

-- One open assignment per employee. Guarded like the newer unique indexes so a
-- database that already contains duplicates gets a NOTICE instead of a failed
-- startup.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM att.employee_shift_assignments
        WHERE effective_to IS NULL
        GROUP BY tenant_id, employee_id HAVING count(*) > 1
    ) THEN
        RAISE NOTICE 'skipping employee_shift_assignments_open_uq: an employee has multiple open shift assignments';
    ELSE
        CREATE UNIQUE INDEX IF NOT EXISTS employee_shift_assignments_open_uq
            ON att.employee_shift_assignments (tenant_id, employee_id)
            WHERE effective_to IS NULL;
    END IF;
END $$;
