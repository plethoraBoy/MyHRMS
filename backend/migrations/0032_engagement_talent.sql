-- Employee engagement & recognition, employee skills, and succession plans.
-- Tenant-owned tables in each tenant's dedicated database. Skills and
-- succession reuse the existing perf.* permissions; engagement gets
-- its own so it can be granted independently.

CREATE TABLE IF NOT EXISTS perf.recognitions (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    giver_employee_id   uuid NOT NULL REFERENCES emp.employees(id) ON DELETE CASCADE,
    receiver_employee_id uuid NOT NULL REFERENCES emp.employees(id) ON DELETE CASCADE,
    category            text NOT NULL DEFAULT 'peer'
                        CHECK (category IN ('peer','manager','values','milestone','customer')),
    message             text NOT NULL CHECK (char_length(message) > 0),
    points              integer NOT NULL DEFAULT 10 CHECK (points >= 0 AND points <= 1000),
    created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS recognitions_tenant_idx ON perf.recognitions (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS perf.engagement_surveys (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    title       text NOT NULL,
    description text NOT NULL DEFAULT '',
    status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','open','closed')),
    opens_on    date,
    closes_on   date CHECK (closes_on IS NULL OR opens_on IS NULL OR closes_on >= opens_on),
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS engagement_surveys_tenant_idx ON perf.engagement_surveys (tenant_id, status);

CREATE TABLE IF NOT EXISTS perf.engagement_responses (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    survey_id   uuid NOT NULL REFERENCES perf.engagement_surveys(id) ON DELETE CASCADE,
    employee_id uuid NOT NULL REFERENCES emp.employees(id) ON DELETE CASCADE,
    score       integer NOT NULL CHECK (score >= 1 AND score <= 5),
    comment     text NOT NULL DEFAULT '',
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (survey_id, employee_id)
);

CREATE TABLE IF NOT EXISTS perf.employee_skills (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    employee_id  uuid NOT NULL REFERENCES emp.employees(id) ON DELETE CASCADE,
    skill        text NOT NULL,
    proficiency  integer NOT NULL CHECK (proficiency >= 1 AND proficiency <= 5),
    assessed_on  date NOT NULL DEFAULT CURRENT_DATE,
    assessed_by  uuid,
    notes        text NOT NULL DEFAULT '',
    created_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, employee_id, skill)
);
CREATE INDEX IF NOT EXISTS employee_skills_employee_idx ON perf.employee_skills (employee_id, skill);

CREATE TABLE IF NOT EXISTS perf.succession_plans (
    id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id               uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    position_title          text NOT NULL,
    candidate_employee_id   uuid NOT NULL REFERENCES emp.employees(id) ON DELETE CASCADE,
    readiness               text NOT NULL DEFAULT 'development_needed'
                            CHECK (readiness IN ('ready_now','ready_1_year','ready_2_years','development_needed')),
    notes                   text NOT NULL DEFAULT '',
    created_at              timestamptz NOT NULL DEFAULT now(),
    updated_at              timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, position_title, candidate_employee_id)
);

-- Permissions and role grants for the engagement module.
INSERT INTO auth.permissions (code, description) VALUES
    ('engagement.view', 'View recognitions and engagement surveys'),
    ('engagement.manage', 'Create surveys and view aggregated results')
ON CONFLICT (code) DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code = 'engagement.view'
WHERE r.tenant_id IS NULL AND r.name IN ('employee', 'manager')
ON CONFLICT DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('engagement.view', 'engagement.manage')
WHERE r.tenant_id IS NULL AND r.name IN ('tenant_admin', 'hr_manager', 'super_admin')
ON CONFLICT DO NOTHING;
