-- Register the expansion modules in the platform marketplace registry.
-- Lifecycle mapping to the marketplace contract:
--   DRAFT     = product_modules.lifecycle draft/development
--   REGISTERED/VALIDATED = module_releases stages generated/validated/tested
--   APPROVED  = lifecycle approved | PUBLISHED = lifecycle published
--   ENABLED   = lifecycle active/deployed (globally) + tenant assignment on
--   SUSPENDED/DISABLED = tenant assignment enabled=false, or lifecycle
--                        deprecated/archived.
-- Enabling for a tenant is validated in set_tenant_module_assignment
-- (exists + published + backend_service + dependencies enabled).
INSERT INTO shared.product_modules
  (code, name, description, category, icon, module_type, frontend_route,
   backend_service, api_namespace, db_ownership, lifecycle, enabled, version, permissions)
VALUES
  ('assets','Asset Management','IT and office asset register with assignment history','Workplace','ri-computer-line','domain','/assets','organization','/api/v1/assets','tenant','active',true,'1.0.0','["asset.view","asset.manage"]'::jsonb),
  ('workforce','Workforce Planning','Positions, headcount plans, budgets and contractor engagements','Workforce Management','ri-team-line','domain','/workforce','organization','/api/v1/workforce','tenant','active',true,'1.0.0','["workforce.view","workforce.manage"]'::jsonb),
  ('engagement','Employee Engagement','Recognition, pulse surveys, skills and succession planning','Talent Management','ri-user-heart-line','domain','/engagement','performance','/api/v1/performance/engagement','tenant','active',true,'1.0.0','["engagement.view","engagement.manage","performance.view","performance.manage"]'::jsonb),
  ('benefits','Benefits Administration','Benefit plans and employee enrollments','Finance','ri-heart-pulse-line','domain','/benefits','payroll','/api/v1/payroll/benefits','tenant','active',true,'1.0.0','["benefits.view","benefits.manage"]'::jsonb),
  ('posh','POSH Case Management','Confidential Internal Committee case handling','Compliance','ri-shield-keyhole-line','domain','/posh','servicedesk','/api/v1/servicedesk/posh-cases','tenant','active',true,'1.0.0','["posh.view","posh.manage"]'::jsonb),
  ('documents','Document Management','Versioned tenant documents with e-signature requests','Administration','ri-file-text-line','domain','/documents','organization','/api/v1/documents','tenant','active',true,'1.0.0','["documents.view","documents.manage"]'::jsonb),
  ('travel','Business Travel','Travel requests with approval and actual-cost closure','Finance','ri-flight-takeoff-line','domain','/travel','expense','/api/v1/expenses/travel','tenant','active',true,'1.0.0','["expense.view","expense.submit","expense.approve"]'::jsonb),
  ('forms','Dynamic Forms','No-code HR forms with tenant-wide submissions','Administration','ri-input-field-line','domain','/forms','organization','/api/v1/forms','tenant','active',true,'1.0.0','["documents.view","documents.manage"]'::jsonb),
  ('reports','Report & Dashboard Builder','Saved reports and dashboards over fixed server datasets','Analytics','ri-bar-chart-line','domain','/reports','organization','/api/v1/reports','tenant','active',true,'1.0.0','["reports.export"]'::jsonb),
  ('workflows','Workflow Builder','Multi-step approval workflows gated by permission','Administration','ri-flow-chart','domain','/workflows','organization','/api/v1/workflows','tenant','active',true,'1.0.0','["documents.view","documents.manage"]'::jsonb),
  ('ai_assistant','AI HR Assistant','Permission-gated, audit-logged AI assistance over tenant policies','Platform','ri-sparkling-line','addon','/documents','organization','/api/v1/ai','tenant','published',true,'1.0.0','["ai.use"]'::jsonb)
ON CONFLICT (code) DO NOTHING;

-- Module dependencies (travel builds on the expense module).
UPDATE shared.product_modules SET dependencies = '["expenses"]'::jsonb WHERE code = 'travel';

-- Entitlements: enterprise gets everything; standard gains documents only.
INSERT INTO shared.plan_modules (plan, module_code)
SELECT 'enterprise', code FROM shared.product_modules
WHERE code IN ('assets','workforce','engagement','benefits','posh','documents','travel','forms','reports','workflows','ai_assistant')
ON CONFLICT DO NOTHING;
INSERT INTO shared.plan_modules (plan, module_code) VALUES ('standard','documents')
ON CONFLICT DO NOTHING;

-- Representative API definitions for the registry/OpenAPI output.
INSERT INTO shared.api_definitions (identifier, name, method, path, service, module_code, permission) VALUES
  ('assets.list','List assets','GET','/api/v1/assets','organization','assets','asset.view'),
  ('assets.assign','Assign asset','POST','/api/v1/assets/{id}/assign','organization','assets','asset.manage'),
  ('workforce.positions','List positions','GET','/api/v1/workforce/positions','organization','workforce','workforce.view'),
  ('engagement.recognitions','List recognitions','GET','/api/v1/performance/recognitions','performance','engagement','engagement.view'),
  ('engagement.surveys','List surveys','GET','/api/v1/performance/engagement/surveys','performance','engagement','engagement.view'),
  ('benefits.plans','List benefit plans','GET','/api/v1/payroll/benefits/plans','payroll','benefits','benefits.view'),
  ('posh.cases','List POSH cases','GET','/api/v1/servicedesk/posh-cases','servicedesk','posh','posh.view'),
  ('documents.list','List documents','GET','/api/v1/documents','organization','documents','documents.view'),
  ('documents.sign','Request signature','POST','/api/v1/documents/{id}/signature-requests','organization','documents','documents.manage'),
  ('travel.list','List travel requests','GET','/api/v1/expenses/travel','expense','travel','expense.view'),
  ('forms.list','List dynamic forms','GET','/api/v1/forms','organization','forms','documents.view'),
  ('reports.execute','Execute report','POST','/api/v1/reports/execute','organization','reports','reports.export'),
  ('workflows.list','List workflows','GET','/api/v1/workflows','organization','workflows','documents.view'),
  ('ai.policy_ask','AI policy assistant','POST','/api/v1/ai/policy-ask','organization','ai_assistant','ai.use')
ON CONFLICT (identifier) DO NOTHING;
