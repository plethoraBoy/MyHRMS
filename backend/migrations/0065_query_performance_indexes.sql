-- Query-performance indexes from the full-stack audit (2026-12): each one
-- backs an existing hot query. Btree where the planner can use a prefix,
-- trigram where the code searches with leading-wildcard ILIKE.
-- pg_trgm ships with the PostgreSQL contrib package the stack already uses
-- (see 0018 pgcrypto / 0045 btree_gist for the same pattern).
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Leave: tenant-wide list sorts by created_at DESC (leave/src/api/applications.rs).
CREATE INDEX IF NOT EXISTS leave_requests_tenant_created_idx
    ON leave.leave_requests (tenant_id, created_at DESC);

-- Payroll: HR-wide payslip list sorts by period (payroll/src/api/payslips.rs).
CREATE INDEX IF NOT EXISTS payslips_tenant_period_idx
    ON payroll.payslips (tenant_id, period_year DESC, period_month DESC);

-- Employee list filters and workforce position fill-count
-- (employee/src/api/employees.rs, people-workforce/src/modules/workforce.rs).
CREATE INDEX IF NOT EXISTS employees_tenant_department_idx ON emp.employees (tenant_id, department_id);
CREATE INDEX IF NOT EXISTS employees_tenant_company_idx ON emp.employees (tenant_id, company_id);
CREATE INDEX IF NOT EXISTS employees_tenant_designation_idx ON emp.employees (tenant_id, designation);

-- Document lists by owner (employee profile, work-management documents).
CREATE INDEX IF NOT EXISTS documents_tenant_owner_idx ON org.documents (tenant_id, owner_employee_id);

-- Platform dashboard aggregates api_metrics with no time predicate
-- (organization/src/control_plane.rs); pair with a retention job.
CREATE INDEX IF NOT EXISTS api_metrics_created_idx ON shared.api_metrics (created_at DESC);

-- School student list sorts by created_at DESC (school-student/src/api.rs).
CREATE INDEX IF NOT EXISTS students_tenant_created_idx ON school.students (tenant_id, created_at DESC);

-- Trigram indexes for leading-wildcard ILIKE searches.
CREATE INDEX IF NOT EXISTS users_email_trgm_idx ON auth.users USING gin (email gin_trgm_ops);
CREATE INDEX IF NOT EXISTS users_full_name_trgm_idx ON auth.users USING gin (full_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS employees_name_trgm_idx
    ON emp.employees USING gin ((first_name || ' ' || last_name) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS employees_number_trgm_idx ON emp.employees USING gin (employee_number gin_trgm_ops);
CREATE INDEX IF NOT EXISTS students_name_trgm_idx
    ON school.students USING gin ((first_name || ' ' || last_name) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS students_number_trgm_idx ON school.students USING gin (student_id gin_trgm_ops);
CREATE INDEX IF NOT EXISTS audit_logs_action_trgm_idx ON shared.audit_logs USING gin (action gin_trgm_ops);
CREATE INDEX IF NOT EXISTS platform_audit_action_trgm_idx
    ON shared.platform_audit_logs USING gin (action gin_trgm_ops);
