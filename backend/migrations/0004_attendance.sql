-- Attendance service schema. Owns att.*; references employees/users by id
-- only (no cross-service foreign keys).

CREATE SCHEMA IF NOT EXISTS att;

CREATE TABLE att.attendance_records (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       uuid NOT NULL,
    employee_id     uuid NOT NULL,
    work_date       date NOT NULL,
    check_in_at     timestamptz,
    check_out_at    timestamptz,
    status          text NOT NULL DEFAULT 'present'
                    CHECK (status IN ('present', 'absent', 'on_leave', 'wfh', 'holiday', 'half_day')),
    source          text NOT NULL DEFAULT 'web'
                    CHECK (source IN ('web', 'manual', 'device')),
    worked_minutes  integer CHECK (worked_minutes IS NULL OR worked_minutes >= 0),
    notes           text,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    -- One record per employee per day: duplicate punches are impossible.
    UNIQUE (tenant_id, employee_id, work_date),
    CHECK (check_out_at IS NULL OR check_in_at IS NULL OR check_out_at > check_in_at)
);
CREATE INDEX attendance_records_tenant_date_idx
    ON att.attendance_records (tenant_id, work_date DESC);
CREATE INDEX attendance_records_employee_date_idx
    ON att.attendance_records (tenant_id, employee_id, work_date DESC);

CREATE TABLE att.correction_requests (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL,
    attendance_id  uuid NOT NULL REFERENCES att.attendance_records(id),
    employee_id    uuid NOT NULL,
    requested_in   timestamptz,
    requested_out  timestamptz,
    reason         text NOT NULL,
    status         text NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
    requested_by   uuid NOT NULL,
    decided_by     uuid,
    decided_at     timestamptz,
    decision_note  text,
    created_at     timestamptz NOT NULL DEFAULT now(),
    CHECK (requested_out IS NULL OR requested_in IS NULL OR requested_out > requested_in)
);
CREATE INDEX correction_requests_tenant_status_idx
    ON att.correction_requests (tenant_id, status, created_at DESC);

CREATE TABLE att.policies (
    tenant_id        uuid PRIMARY KEY,
    shift_start      time NOT NULL DEFAULT '09:30',
    shift_end        time NOT NULL DEFAULT '18:30',
    grace_minutes    integer NOT NULL DEFAULT 10 CHECK (grace_minutes >= 0),
    half_day_minutes integer NOT NULL DEFAULT 240 CHECK (half_day_minutes > 0),
    updated_at       timestamptz NOT NULL DEFAULT now()
);

-- Permissions and role grants for this module.
INSERT INTO auth.permissions (code, description) VALUES
    ('attendance.view', 'View attendance records'),
    ('attendance.correct', 'Submit attendance corrections'),
    ('attendance.approve', 'Approve or reject attendance corrections'),
    ('attendance.manage', 'Manage attendance policies')
ON CONFLICT (code) DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('attendance.view', 'attendance.correct')
WHERE r.tenant_id IS NULL AND r.name = 'employee'
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('attendance.view', 'attendance.correct', 'attendance.approve')
WHERE r.tenant_id IS NULL AND r.name = 'manager'
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('attendance.view', 'attendance.correct', 'attendance.approve', 'attendance.manage')
WHERE r.tenant_id IS NULL AND r.name IN ('tenant_admin', 'hr_manager')
ON CONFLICT DO NOTHING;
