-- Feature-level entitlement defaults (product spec).
-- ai.assistant and reports.custom are enabled; every other feature is off.
-- Tenant overrides are not seeded: tenants opt in/out per feature later.

-- Enabled features stay active.
INSERT INTO shared.module_features (code, module_code, name, description, status, version)
VALUES
  ('ai.assistant', 'ai_assistant', 'AI assistance', 'Policy assistant, document intelligence and the AI HR suite endpoints', 'active', '1.0.0'),
  ('reports.custom', 'reports', 'Custom reports & dashboards', 'Saved reports, dashboards and report execution over fixed presets', 'active', '1.0.0')
ON CONFLICT (code) DO UPDATE SET
  module_code = EXCLUDED.module_code,
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  status = EXCLUDED.status,
  version = EXCLUDED.version;

-- Disabled features are explicitly inactive.
INSERT INTO shared.module_features (code, module_code, name, description, status, version)
VALUES
  ('attendance.biometric', 'attendance', 'Biometric integration', 'Device-based clock in/out', 'inactive', '1.0.0'),
  ('attendance.geofencing', 'attendance', 'Geofencing', 'Location-bound clock in/out', 'inactive', '1.0.0'),
  ('attendance.overtime', 'attendance', 'Overtime', 'Overtime calculation and approvals', 'inactive', '1.0.0'),
  ('attendance.shifts', 'attendance', 'Shift scheduling', 'Shift planning and templates', 'inactive', '1.0.0'),
  ('payroll.processing', 'payroll', 'Salary processing', 'Run and calculate payroll', 'inactive', '1.0.0'),
  ('payroll.tax', 'payroll', 'Tax calculations', 'Tax computation components', 'inactive', '1.0.0'),
  ('payroll.payslips', 'payroll', 'Payslip generation', 'Employee payslip PDF', 'inactive', '1.0.0'),
  ('payroll.reports', 'payroll', 'Payroll reports', 'Statutory and summary reports', 'inactive', '1.0.0'),
  ('recruitment.jobs', 'recruitment', 'Job postings', 'Publish and manage job openings', 'inactive', '1.0.0'),
  ('recruitment.ats', 'recruitment', 'Applicant tracking', 'Candidate pipeline', 'inactive', '1.0.0'),
  ('recruitment.interviews', 'recruitment', 'Interview management', 'Scheduling and feedback', 'inactive', '1.0.0')
ON CONFLICT (code) DO UPDATE SET
  module_code = EXCLUDED.module_code,
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  status = EXCLUDED.status,
  version = EXCLUDED.version;
