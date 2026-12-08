-- Performance management schema. Owns perf.*; references employees/users by id only.

CREATE SCHEMA IF NOT EXISTS perf;

CREATE TABLE perf.cycles (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    uuid NOT NULL,
    name         text NOT NULL,
    period_start date NOT NULL,
    period_end   date NOT NULL,
    status       text NOT NULL DEFAULT 'draft'
                 CHECK (status IN ('draft', 'active', 'review', 'calibration', 'closed')),
    created_by   uuid NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    CHECK (period_end >= period_start)
);
CREATE INDEX cycles_tenant_idx ON perf.cycles (tenant_id, period_start DESC);

CREATE TABLE perf.competencies (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid, -- NULL = platform default
    name        text NOT NULL,
    description text NOT NULL DEFAULT '',
    UNIQUE (tenant_id, name)
);
INSERT INTO perf.competencies (tenant_id, name, description) VALUES
    (NULL, 'Communication', 'Clarity, listening and written communication'),
    (NULL, 'Ownership', 'Takes responsibility and follows through'),
    (NULL, 'Technical depth', 'Quality and soundness of the work itself'),
    (NULL, 'Collaboration', 'Works well across teams'),
    (NULL, 'Leadership', 'Guides others and raises the bar')
ON CONFLICT DO NOTHING;

CREATE TABLE perf.goals (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL,
    cycle_id    uuid REFERENCES perf.cycles(id),
    employee_id uuid NOT NULL,
    title       text NOT NULL,
    description text NOT NULL DEFAULT '',
    category    text NOT NULL DEFAULT 'individual',
    weight      numeric(5,2) NOT NULL DEFAULT 0 CHECK (weight >= 0 AND weight <= 100),
    progress    numeric(5,2) NOT NULL DEFAULT 0 CHECK (progress >= 0 AND progress <= 100),
    status      text NOT NULL DEFAULT 'active'
                CHECK (status IN ('draft', 'active', 'achieved', 'missed')),
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX goals_employee_cycle_idx ON perf.goals (tenant_id, employee_id, cycle_id);

CREATE TABLE perf.key_results (
    id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL,
    goal_id   uuid NOT NULL REFERENCES perf.goals(id) ON DELETE CASCADE,
    title     text NOT NULL,
    progress  numeric(5,2) NOT NULL DEFAULT 0 CHECK (progress >= 0 AND progress <= 100)
);
CREATE INDEX key_results_goal_idx ON perf.key_results (tenant_id, goal_id);

CREATE TABLE perf.reviews (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id          uuid NOT NULL,
    cycle_id           uuid NOT NULL REFERENCES perf.cycles(id),
    employee_id        uuid NOT NULL,
    reviewer_id        uuid, -- the manager's user id, resolved by the owning service
    self_assessment    text,
    manager_assessment text,
    rating             numeric(3,1) CHECK (rating BETWEEN 1.0 AND 5.0),
    status             text NOT NULL DEFAULT 'pending'
                       CHECK (status IN ('pending', 'self_submitted', 'completed')),
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now(),
    UNIQUE (cycle_id, employee_id)
);
CREATE INDEX reviews_tenant_status_idx ON perf.reviews (tenant_id, status, created_at DESC);

CREATE TABLE perf.review_feedback (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  uuid NOT NULL,
    review_id  uuid NOT NULL REFERENCES perf.reviews(id) ON DELETE CASCADE,
    author_id  uuid NOT NULL,
    kind       text NOT NULL CHECK (kind IN ('self', 'manager', 'peer')),
    comment    text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE perf.review_competencies (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     uuid NOT NULL,
    review_id     uuid NOT NULL REFERENCES perf.reviews(id) ON DELETE CASCADE,
    competency_id uuid NOT NULL REFERENCES perf.competencies(id),
    rating        numeric(3,1) NOT NULL CHECK (rating BETWEEN 1.0 AND 5.0),
    UNIQUE (review_id, competency_id)
);

INSERT INTO auth.permissions (code, description) VALUES
    ('performance.view', 'View own goals and reviews'),
    ('performance.manage', 'Manage cycles, goals and competencies'),
    ('performance.review', 'Review employees: manager assessment and rating')
ON CONFLICT (code) DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('performance.view')
WHERE r.tenant_id IS NULL AND r.name IN ('employee', 'manager')
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('performance.view', 'performance.review')
WHERE r.tenant_id IS NULL AND r.name = 'manager'
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('performance.view', 'performance.manage', 'performance.review')
WHERE r.tenant_id IS NULL AND r.name IN ('tenant_admin', 'hr_manager')
ON CONFLICT DO NOTHING;
