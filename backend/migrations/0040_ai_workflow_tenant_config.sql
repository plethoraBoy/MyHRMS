-- AI tenant configuration + usage metering basis (audit_logs already holds
-- per-call records), workflow versioning/publishing + step history +
-- subject data for conditions, wider report preset catalogue, tenant
-- settings (branding/locale), and custom employee fields.

CREATE TABLE IF NOT EXISTS org.ai_settings (
    tenant_id     uuid PRIMARY KEY REFERENCES org.tenants(id) ON DELETE CASCADE,
    enabled       boolean NOT NULL DEFAULT true,
    provider      text NOT NULL DEFAULT 'none' CHECK (provider IN ('none','external')),
    model         text NOT NULL DEFAULT '',
    monthly_quota integer NOT NULL DEFAULT 0 CHECK (monthly_quota >= 0),
    updated_at    timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE org.workflow_definitions
    ADD COLUMN IF NOT EXISTS version int NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS is_published boolean NOT NULL DEFAULT false;

ALTER TABLE org.workflow_instances
    ADD COLUMN IF NOT EXISTS subject_data jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS org.workflow_step_events (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    instance_id uuid NOT NULL REFERENCES org.workflow_instances(id) ON DELETE CASCADE,
    step_index  integer NOT NULL DEFAULT 0,
    action      text NOT NULL CHECK (action IN ('started','approved','rejected','skipped','completed')),
    actor_user_id uuid,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS workflow_step_events_instance_idx
    ON org.workflow_step_events (instance_id, created_at);

ALTER TABLE org.saved_reports DROP CONSTRAINT IF EXISTS saved_reports_preset_check;
ALTER TABLE org.saved_reports ADD CONSTRAINT saved_reports_preset_check
    CHECK (preset IN ('employees_by_status','employees_by_department','hires_by_month',
                      'leave_by_type','open_tickets_by_priority',
                      'payroll_cost_by_department','recruitment_pipeline',
                      'attendance_absences','asset_utilization','engagement_responses'));

CREATE TABLE IF NOT EXISTS org.tenant_settings (
    tenant_id uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    key       text NOT NULL,
    value     text NOT NULL DEFAULT '',
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, key)
);

CREATE TABLE IF NOT EXISTS emp.custom_field_definitions (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    field_key   text NOT NULL,
    label       text NOT NULL,
    field_type  text NOT NULL DEFAULT 'text' CHECK (field_type IN ('text','number','date','select')),
    options     jsonb NOT NULL DEFAULT '[]'::jsonb,
    sort_order  integer NOT NULL DEFAULT 0,
    is_active   boolean NOT NULL DEFAULT true,
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, field_key)
);

CREATE TABLE IF NOT EXISTS emp.employee_custom_values (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    employee_id uuid NOT NULL REFERENCES emp.employees(id) ON DELETE CASCADE,
    definition_id uuid NOT NULL REFERENCES emp.custom_field_definitions(id) ON DELETE CASCADE,
    value_text  text NOT NULL DEFAULT '',
    updated_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (employee_id, definition_id)
);
CREATE INDEX IF NOT EXISTS employee_custom_values_employee_idx
    ON emp.employee_custom_values (employee_id);
