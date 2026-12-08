-- Learning management schema. Owns learn.*; references employees/users by id only.

CREATE SCHEMA IF NOT EXISTS learn;

CREATE TABLE learn.programs (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL,
    name        text NOT NULL,
    description text NOT NULL DEFAULT '',
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, name)
);

CREATE TABLE learn.courses (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id        uuid NOT NULL,
    program_id       uuid REFERENCES learn.programs(id),
    title            text NOT NULL,
    description      text NOT NULL DEFAULT '',
    category         text NOT NULL DEFAULT 'general',
    duration_minutes integer NOT NULL DEFAULT 60 CHECK (duration_minutes > 0),
    is_mandatory     boolean NOT NULL DEFAULT false,
    is_active        boolean NOT NULL DEFAULT true,
    created_by       uuid NOT NULL,
    created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX courses_tenant_idx ON learn.courses (tenant_id, is_active, created_at DESC);

CREATE TABLE learn.sessions (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    uuid NOT NULL,
    course_id    uuid NOT NULL REFERENCES learn.courses(id) ON DELETE CASCADE,
    starts_at    timestamptz NOT NULL,
    ends_at      timestamptz NOT NULL,
    location     text NOT NULL DEFAULT 'Online',
    facilitator  text,
    capacity     integer NOT NULL DEFAULT 20 CHECK (capacity > 0),
    created_at   timestamptz NOT NULL DEFAULT now(),
    CHECK (ends_at > starts_at)
);
CREATE INDEX sessions_course_idx ON learn.sessions (tenant_id, course_id, starts_at);

CREATE TABLE learn.enrollments (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    uuid NOT NULL,
    session_id   uuid NOT NULL REFERENCES learn.sessions(id) ON DELETE CASCADE,
    employee_id  uuid NOT NULL,
    status       text NOT NULL DEFAULT 'enrolled'
                 CHECK (status IN ('enrolled', 'attended', 'completed', 'cancelled', 'no_show')),
    score        numeric(5,2) CHECK (score IS NULL OR (score >= 0 AND score <= 100)),
    completed_at timestamptz,
    created_at   timestamptz NOT NULL DEFAULT now(),
    -- One enrollment per employee per session.
    UNIQUE (session_id, employee_id)
);
CREATE INDEX enrollments_employee_idx ON learn.enrollments (tenant_id, employee_id, created_at DESC);

CREATE TABLE learn.certifications (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL,
    employee_id uuid NOT NULL,
    name        text NOT NULL,
    issuer      text NOT NULL DEFAULT '',
    issued_on   date NOT NULL,
    expires_on  date,
    created_by  uuid NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    CHECK (expires_on IS NULL OR expires_on >= issued_on)
);
CREATE INDEX certifications_employee_idx ON learn.certifications (tenant_id, employee_id, expires_on);

INSERT INTO auth.permissions (code, description) VALUES
    ('learning.view', 'View the learning catalogue and own enrollments'),
    ('learning.manage', 'Manage courses, sessions, enrollments and certifications')
ON CONFLICT (code) DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('learning.view')
WHERE r.tenant_id IS NULL AND r.name IN ('employee', 'manager')
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('learning.view', 'learning.manage')
WHERE r.tenant_id IS NULL AND r.name IN ('tenant_admin', 'hr_manager')
ON CONFLICT DO NOTHING;
