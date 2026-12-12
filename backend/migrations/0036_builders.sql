-- No-code builders: dynamic forms, saved reports & dashboards (over fixed,
-- server-defined datasets -- never arbitrary SQL), and a generic workflow
-- engine whose steps are gated by named permissions.
CREATE TABLE IF NOT EXISTS org.dynamic_forms (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    title          text NOT NULL,
    description    text NOT NULL DEFAULT '',
    fields         jsonb NOT NULL DEFAULT '[]'::jsonb,
    is_active      boolean NOT NULL DEFAULT true,
    created_by_user_id uuid NOT NULL,
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dynamic_forms_tenant_idx ON org.dynamic_forms (tenant_id, is_active);

CREATE TABLE IF NOT EXISTS org.dynamic_form_submissions (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    form_id         uuid NOT NULL REFERENCES org.dynamic_forms(id) ON DELETE CASCADE,
    submitted_by_user_id uuid NOT NULL,
    data            jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dynamic_form_submissions_form_idx ON org.dynamic_form_submissions (form_id, created_at DESC);

CREATE TABLE IF NOT EXISTS org.saved_reports (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    name        text NOT NULL,
    preset      text NOT NULL CHECK (preset IN ('employees_by_status','employees_by_department','hires_by_month','leave_by_type','open_tickets_by_priority')),
    filters     jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_by_user_id uuid NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS org.dashboards (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    name        text NOT NULL,
    widgets     jsonb NOT NULL DEFAULT '[]'::jsonb,
    created_by_user_id uuid NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS org.workflow_definitions (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    name        text NOT NULL,
    subject_type text NOT NULL DEFAULT 'dynamic_form',
    steps       jsonb NOT NULL DEFAULT '[]'::jsonb,
    is_active   boolean NOT NULL DEFAULT true,
    created_by_user_id uuid NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS org.workflow_instances (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    workflow_id uuid NOT NULL REFERENCES org.workflow_definitions(id) ON DELETE CASCADE,
    subject_type text NOT NULL,
    subject_id  uuid,
    current_step integer NOT NULL DEFAULT 0,
    status      text NOT NULL DEFAULT 'running' CHECK (status IN ('running','completed','cancelled')),
    started_by_user_id uuid NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS workflow_instances_tenant_idx ON org.workflow_instances (tenant_id, status);
