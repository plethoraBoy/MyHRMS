-- MyHRMSAdmin product control plane: module/API/service/feature definitions.
-- All tables live in the platform database (admin_hrms). Tenant HR data never does.

-- Extend the existing product module registry with full studio metadata.
ALTER TABLE shared.product_modules
    ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'Core HR',
    ADD COLUMN IF NOT EXISTS icon text,
    ADD COLUMN IF NOT EXISTS module_type text NOT NULL DEFAULT 'domain',
    ADD COLUMN IF NOT EXISTS parent_code text,
    ADD COLUMN IF NOT EXISTS frontend_route text,
    ADD COLUMN IF NOT EXISTS backend_service text,
    ADD COLUMN IF NOT EXISTS api_namespace text,
    ADD COLUMN IF NOT EXISTS db_ownership text,
    ADD COLUMN IF NOT EXISTS dependencies jsonb NOT NULL DEFAULT '[]',
    ADD COLUMN IF NOT EXISTS permissions jsonb NOT NULL DEFAULT '[]',
    ADD COLUMN IF NOT EXISTS lifecycle text NOT NULL DEFAULT 'draft'
        CHECK (lifecycle IN ('draft','development','testing','published','active','deprecated','archived'));

CREATE TABLE IF NOT EXISTS shared.module_features (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code         text NOT NULL UNIQUE,
    module_code  text NOT NULL REFERENCES shared.product_modules(code) ON DELETE CASCADE,
    name         text NOT NULL,
    description  text NOT NULL DEFAULT '',
    dependencies jsonb NOT NULL DEFAULT '[]',
    status       text NOT NULL DEFAULT 'draft',
    version      text NOT NULL DEFAULT '1.0.0',
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS module_features_module_idx ON shared.module_features (module_code);

CREATE TABLE IF NOT EXISTS shared.api_definitions (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    identifier      text NOT NULL UNIQUE,
    name            text NOT NULL,
    method          text NOT NULL CHECK (method IN ('GET','POST','PUT','PATCH','DELETE')),
    path            text NOT NULL,
    description     text NOT NULL DEFAULT '',
    service         text NOT NULL,
    module_code     text REFERENCES shared.product_modules(code) ON DELETE SET NULL,
    version         text NOT NULL DEFAULT '1.0.0',
    auth_required   boolean NOT NULL DEFAULT true,
    permission      text,
    tenant_scope    text NOT NULL DEFAULT 'tenant',
    request_schema  jsonb NOT NULL DEFAULT '{}',
    response_schema jsonb NOT NULL DEFAULT '{}',
    rate_limit      integer,
    status          text NOT NULL DEFAULT 'active',
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS api_definitions_service_idx ON shared.api_definitions (service);
CREATE INDEX IF NOT EXISTS api_definitions_module_idx ON shared.api_definitions (module_code);

CREATE TABLE IF NOT EXISTS shared.service_registry (
    identifier   text PRIMARY KEY,
    name         text NOT NULL,
    purpose      text NOT NULL DEFAULT '',
    port         integer NOT NULL,
    base_url     text NOT NULL,
    version      text NOT NULL DEFAULT '1.0.0',
    dependencies jsonb NOT NULL DEFAULT '[]',
    status       text NOT NULL DEFAULT 'active',
    updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS shared.plan_modules (
    plan        text NOT NULL,
    module_code text NOT NULL REFERENCES shared.product_modules(code) ON DELETE CASCADE,
    enabled     boolean NOT NULL DEFAULT true,
    PRIMARY KEY (plan, module_code)
);

CREATE TABLE IF NOT EXISTS shared.tenant_features (
    tenant_id    uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    feature_code text NOT NULL REFERENCES shared.module_features(code) ON DELETE CASCADE,
    enabled      boolean NOT NULL DEFAULT true,
    updated_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, feature_code)
);

CREATE TABLE IF NOT EXISTS shared.module_releases (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    module_code  text NOT NULL REFERENCES shared.product_modules(code) ON DELETE CASCADE,
    version      text NOT NULL,
    stage        text NOT NULL DEFAULT 'draft'
                 CHECK (stage IN ('draft','generated','validated','tested','published','deployed','rolled_back')),
    build_status text,
    test_status  text,
    notes        text NOT NULL DEFAULT '',
    artifacts    jsonb NOT NULL DEFAULT '[]',
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS module_releases_module_idx ON shared.module_releases (module_code, created_at DESC);

CREATE TABLE IF NOT EXISTS shared.api_metrics (
    id          bigserial PRIMARY KEY,
    api_id      uuid REFERENCES shared.api_definitions(id) ON DELETE CASCADE,
    tenant_id   uuid,
    status_code integer NOT NULL,
    duration_ms integer NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS api_metrics_api_idx ON shared.api_metrics (api_id, created_at DESC);

-- Seed the real, existing services. Service registration must reflect actual binaries.
INSERT INTO shared.service_registry (identifier, name, purpose, port, base_url, dependencies) VALUES
 ('gateway','Gateway','Public API gateway and routing',8080,'http://gateway:8080','["auth","organization","employee","leave","notification","attendance","payroll","recruitment","performance","learning","expense","servicedesk","onboarding"]'),
 ('auth','Auth','Login, JWT, MFA, users and roles',8081,'http://auth:8081','[]'),
 ('organization','Organization','Companies, departments and platform control plane',8082,'http://organization:8082','[]'),
 ('employee','Employee','Employee directory and lifecycle',8083,'http://employee:8083','["auth","organization"]'),
 ('leave','Leave','Leave types, balances and approvals',8084,'http://leave:8084','["employee"]'),
 ('notification','Notification','Outbox consumer and notification center',8085,'http://notification:8085','[]'),
 ('attendance','Attendance','Attendance records, policies and corrections',8086,'http://attendance:8086','["employee"]'),
 ('payroll','Payroll','Payroll runs and payslips',8087,'http://payroll:8087','["employee"]'),
 ('recruitment','Recruitment','Requisitions, candidates and offers',8088,'http://recruitment:8088','[]'),
 ('performance','Performance','Goals, cycles and reviews',8089,'http://performance:8089','["employee"]'),
 ('learning','Learning','Courses, sessions and certifications',8090,'http://learning:8090','["employee"]'),
 ('expense','Expense','Expense categories and claims',8091,'http://expense:8091','["employee"]'),
 ('servicedesk','Service desk','HR service tickets',8092,'http://servicedesk:8092','["employee"]'),
 ('onboarding','Onboarding','Onboarding and offboarding cases',8093,'http://onboarding:8093','["employee"]')
ON CONFLICT (identifier) DO UPDATE SET purpose = EXCLUDED.purpose, base_url = EXCLUDED.base_url,
    dependencies = EXCLUDED.dependencies, updated_at = now();

-- Enrich the modules that already exist with real ownership metadata.
UPDATE shared.product_modules SET
    category = CASE code
        WHEN 'employees' THEN 'Core HR' WHEN 'leave' THEN 'Workforce Management'
        WHEN 'attendance' THEN 'Workforce Management' WHEN 'payroll' THEN 'Payroll'
        WHEN 'recruitment' THEN 'Recruitment' WHEN 'performance' THEN 'Talent Management'
        WHEN 'learning' THEN 'Talent Management' WHEN 'expenses' THEN 'Finance'
        WHEN 'servicedesk' THEN 'Employee Experience' WHEN 'onboarding' THEN 'Core HR'
        ELSE category END,
    icon = CASE code
        WHEN 'employees' THEN 'ri-group-line' WHEN 'leave' THEN 'ri-calendar-line'
        WHEN 'attendance' THEN 'ri-time-line' WHEN 'payroll' THEN 'ri-money-rupee-circle-line'
        WHEN 'recruitment' THEN 'ri-user-search-line' WHEN 'performance' THEN 'ri-award-line'
        WHEN 'learning' THEN 'ri-book-open-line' WHEN 'expenses' THEN 'ri-receipt-line'
        WHEN 'servicedesk' THEN 'ri-customer-service-2-line' WHEN 'onboarding' THEN 'ri-user-add-line'
        ELSE icon END,
    module_type = 'domain',
    frontend_route = '/' || code,
    backend_service = CASE code
        WHEN 'employees' THEN 'employee' WHEN 'expenses' THEN 'expense'
        WHEN 'servicedesk' THEN 'servicedesk' ELSE code END,
    api_namespace = '/api/v1/' || CASE code
        WHEN 'employees' THEN 'employees' WHEN 'expenses' THEN 'expenses'
        WHEN 'servicedesk' THEN 'servicedesk' ELSE code END,
    db_ownership = 'tenant',
    lifecycle = CASE WHEN enabled THEN 'active' ELSE 'deprecated' END,
    permissions = '["module.view"]'::jsonb
WHERE code IN ('employees','attendance','leave','payroll','recruitment','performance','learning','expenses','servicedesk','onboarding');

INSERT INTO shared.product_modules (code, name, description, category, icon, frontend_route, backend_service, api_namespace, db_ownership, lifecycle, enabled)
VALUES
 ('analytics','Workforce Analytics','Dashboards and HR metrics','Analytics','ri-bar-chart-line','/analytics','employee','/api/v1/employees','tenant','active',true),
 ('notifications','Notification Center','In-app notifications','Administration','ri-notification-3-line','/notifications','notification','/api/v1/notifications','tenant','active',true),
 ('access','Access Control','Users, roles and permissions','Administration','ri-shield-keyhole-line','/access','auth','/api/v1/auth','tenant','active',true),
 ('organization','Organization Structure','Companies and departments','Core HR','ri-building-2-line','/organization','organization','/api/v1/organization','tenant','active',true),
 ('platform','MyHRMSAdmin Control Center','SaaS product and tenant control plane','Administration','ri-settings-3-line','/platform','organization','/api/v1/platform','platform','active',true)
ON CONFLICT (code) DO NOTHING;

-- Real feature flags for existing modules.
INSERT INTO shared.module_features (code, module_code, name, description) VALUES
 ('attendance.biometric','attendance','Biometric integration','Device-based clock in/out'),
 ('attendance.shifts','attendance','Shift scheduling','Shift planning and templates'),
 ('attendance.overtime','attendance','Overtime','Overtime calculation and approvals'),
 ('attendance.geofencing','attendance','Geofencing','Location-bound clock in/out'),
 ('payroll.processing','payroll','Salary processing','Run and calculate payroll'),
 ('payroll.tax','payroll','Tax calculations','Tax computation components'),
 ('payroll.payslips','payroll','Payslip generation','Employee payslip PDF'),
 ('payroll.reports','payroll','Payroll reports','Statutory and summary reports'),
 ('recruitment.jobs','recruitment','Job postings','Publish and manage job openings'),
 ('recruitment.ats','recruitment','Applicant tracking','Candidate pipeline'),
 ('recruitment.interviews','recruitment','Interview management','Scheduling and feedback')
ON CONFLICT (code) DO NOTHING;

-- Seed real API definitions from the current routers (representative endpoints).
INSERT INTO shared.api_definitions (identifier, name, method, path, service, module_code, permission) VALUES
 ('auth.login','Login','POST','/api/v1/auth/login','auth','access','auth.login'),
 ('auth.mfa.enroll','MFA enroll','POST','/api/v1/auth/mfa/enroll','auth','access','auth.mfa.manage'),
 ('org.companies.list','List companies','GET','/api/v1/organization/companies','organization','organization','organization.view'),
 ('org.departments.list','List departments','GET','/api/v1/organization/departments','organization','organization','organization.view'),
 ('emp.list','List employees','GET','/api/v1/employees','employee','employees','employee.view'),
 ('emp.create','Create employee','POST','/api/v1/employees','employee','employees','employee.create'),
 ('emp.analytics','Workforce analytics','GET','/api/v1/employees/analytics','employee','analytics','reports.export'),
 ('leave.types','List leave types','GET','/api/v1/leave/types','leave','leave','leave.view'),
 ('leave.applications','List applications','GET','/api/v1/leave/applications','leave','leave','leave.view'),
 ('leave.apply','Apply for leave','POST','/api/v1/leave/applications','leave','leave','leave.apply'),
 ('notifications.list','List notifications','GET','/api/v1/notifications','notification','notifications','notification.view'),
 ('attendance.records','Attendance records','GET','/api/v1/attendance/records','attendance','attendance','attendance.view'),
 ('payroll.runs','Payroll runs','GET','/api/v1/payroll/runs','payroll','payroll','payroll.view'),
 ('recruitment.requisitions','Requisitions','GET','/api/v1/recruitment/requisitions','recruitment','recruitment','recruitment.view'),
 ('performance.goals','Goals','GET','/api/v1/performance/goals','performance','performance','performance.view'),
 ('learning.courses','Courses','GET','/api/v1/learning/courses','learning','learning','learning.view'),
 ('expense.claims','Expense claims','GET','/api/v1/expenses/claims','expense','expenses','expense.view'),
 ('servicedesk.tickets','Tickets','GET','/api/v1/servicedesk/tickets','servicedesk','servicedesk','servicedesk.view'),
 ('onboarding.cases','Onboarding cases','GET','/api/v1/onboarding/cases','onboarding','onboarding','onboarding.view'),
 ('platform.organizations','Platform organisations','GET','/api/v1/platform/organizations','organization','platform','platform.manage')
ON CONFLICT (identifier) DO NOTHING;

-- Default plan entitlements: standard gets core modules; enterprise gets all.
INSERT INTO shared.plan_modules (plan, module_code)
SELECT 'standard', code FROM shared.product_modules
WHERE code IN ('employees','organization','leave','attendance','notifications','access','onboarding','analytics')
ON CONFLICT DO NOTHING;
INSERT INTO shared.plan_modules (plan, module_code)
SELECT 'enterprise', code FROM shared.product_modules
ON CONFLICT DO NOTHING;
