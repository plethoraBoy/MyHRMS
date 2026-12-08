-- Recruitment / ATS schema. Owns recruit.*; references other domains by id only.

CREATE SCHEMA IF NOT EXISTS recruit;

CREATE TABLE recruit.stages (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  uuid, -- NULL = platform default, tenants can add their own
    key        text NOT NULL,
    label      text NOT NULL,
    position   integer NOT NULL,
    kind       text NOT NULL DEFAULT 'pipeline' CHECK (kind IN ('pipeline', 'hired', 'rejected')),
    UNIQUE (tenant_id, key)
);

INSERT INTO recruit.stages (tenant_id, key, label, position, kind) VALUES
    (NULL, 'applied', 'Applied', 1, 'pipeline'),
    (NULL, 'screening', 'Screening', 2, 'pipeline'),
    (NULL, 'interview', 'Interview', 3, 'pipeline'),
    (NULL, 'offer', 'Offer', 4, 'pipeline'),
    (NULL, 'hired', 'Hired', 5, 'hired'),
    (NULL, 'rejected', 'Rejected', 6, 'rejected')
ON CONFLICT DO NOTHING;

CREATE TABLE recruit.requisitions (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       uuid NOT NULL,
    company_id      uuid NOT NULL,
    department_id   uuid,
    title           text NOT NULL,
    description     text NOT NULL DEFAULT '',
    employment_type text NOT NULL DEFAULT 'full_time',
    openings        integer NOT NULL DEFAULT 1 CHECK (openings > 0),
    status          text NOT NULL DEFAULT 'open'
                    CHECK (status IN ('draft', 'open', 'on_hold', 'closed')),
    requested_by    uuid NOT NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX requisitions_tenant_status_idx ON recruit.requisitions (tenant_id, status, created_at DESC);

CREATE TABLE recruit.candidates (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id  uuid NOT NULL,
    first_name text NOT NULL,
    last_name  text NOT NULL,
    email      text NOT NULL,
    phone      text,
    source     text NOT NULL DEFAULT 'direct',
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX candidates_tenant_email_idx ON recruit.candidates (tenant_id, lower(email));

CREATE TABLE recruit.applications (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL,
    requisition_id uuid NOT NULL REFERENCES recruit.requisitions(id),
    candidate_id   uuid NOT NULL REFERENCES recruit.candidates(id),
    stage          text NOT NULL DEFAULT 'applied',
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (requisition_id, candidate_id)
);
CREATE INDEX applications_tenant_stage_idx ON recruit.applications (tenant_id, stage, created_at DESC);

CREATE TABLE recruit.interviews (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL,
    application_id uuid NOT NULL REFERENCES recruit.applications(id) ON DELETE CASCADE,
    scheduled_at   timestamptz NOT NULL,
    mode           text NOT NULL DEFAULT 'video' CHECK (mode IN ('video', 'phone', 'onsite')),
    interviewer_id uuid,
    feedback       text,
    rating         integer CHECK (rating BETWEEN 1 AND 5),
    outcome        text NOT NULL DEFAULT 'pending' CHECK (outcome IN ('pending', 'pass', 'fail')),
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX interviews_application_idx ON recruit.interviews (tenant_id, application_id, scheduled_at);

CREATE TABLE recruit.offers (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL,
    application_id uuid NOT NULL REFERENCES recruit.applications(id),
    position_title text NOT NULL,
    salary_amount  numeric(14,2) NOT NULL CHECK (salary_amount > 0),
    currency       char(3) NOT NULL DEFAULT 'INR',
    status         text NOT NULL DEFAULT 'draft'
                   CHECK (status IN ('draft', 'pending_approval', 'approved', 'rejected', 'sent', 'accepted', 'declined')),
    created_by     uuid NOT NULL,
    decided_by     uuid,
    decided_at     timestamptz,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);
-- One live offer per application; declined/rejected offers stay as history.
CREATE UNIQUE INDEX offers_live_application_idx
    ON recruit.offers (application_id)
    WHERE status NOT IN ('declined', 'rejected');

INSERT INTO auth.permissions (code, description) VALUES
    ('recruitment.view', 'View requisitions, candidates and pipeline'),
    ('recruitment.manage', 'Manage requisitions, candidates, interviews and offers'),
    ('recruitment.approve', 'Approve or reject offers')
ON CONFLICT (code) DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code IN ('recruitment.view', 'recruitment.manage', 'recruitment.approve')
WHERE r.tenant_id IS NULL AND r.name IN ('tenant_admin', 'hr_manager')
ON CONFLICT DO NOTHING;
