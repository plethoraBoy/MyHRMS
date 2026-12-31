-- Additional query-performance indexes from the full-stack performance audit.
-- Each index backs a hot path identified during the audit:
--   - Employee list: filter by status, order by employee_number
--   - Employee list: search by name/number (trigram support already in 0065)
--   - Leave: list by tenant + status + employee
--   - Attendance: tenant + work_date lookups
--   - Payroll: runs by tenant + period
--   - Service desk: tickets by tenant + status
--   - Expense: claims by tenant + status + employee
-- Index-only: no data or behaviour changes. Run during a maintenance window
-- on large tenant databases.

-- Employee list: status filter is a common predicate with no supporting index.
CREATE INDEX IF NOT EXISTS employees_tenant_status_idx
    ON emp.employees (tenant_id, status);

-- Employee list: default ordering is by employee_number; a tenant-leading
-- index on it avoids a sort for the common unfiltered list.
CREATE INDEX IF NOT EXISTS employees_tenant_number_idx
    ON emp.employees (tenant_id, employee_number);

-- Leave applications: the list endpoint filters tenant + status + page.
CREATE INDEX IF NOT EXISTS leave_applications_tenant_status_idx
    ON leave.leave_applications (tenant_id, status, created_at DESC);

-- Leave applications: employee-scoped list (my leave).
CREATE INDEX IF NOT EXISTS leave_applications_tenant_employee_idx
    ON leave.leave_applications (tenant_id, employee_id, created_at DESC);

-- Attendance records: tenant-scoped lookups by work date.
CREATE INDEX IF NOT EXISTS attendance_records_tenant_work_date_idx
    ON attendance.attendance_records (tenant_id, work_date DESC);

-- Attendance corrections: pending list used by approval inbox.
CREATE INDEX IF NOT EXISTS attendance_corrections_tenant_status_idx
    ON attendance.attendance_corrections (tenant_id, status, created_at DESC);

-- Payroll runs: list by tenant ordered by period.
CREATE INDEX IF NOT EXISTS payroll_runs_tenant_period_idx
    ON payroll.runs (tenant_id, year DESC, month DESC);

-- Expense claims: tenant + status list used by the claims index page.
CREATE INDEX IF NOT EXISTS expense_claims_tenant_status_idx
    ON expense.claims (tenant_id, status, created_at DESC);

-- Expense claims: employee-scoped list (my claims).
CREATE INDEX IF NOT EXISTS expense_claims_tenant_employee_idx
    ON expense.claims (tenant_id, employee_id, created_at DESC);

-- Service desk tickets: tenant + status list used by ticket views.
CREATE INDEX IF NOT EXISTS servicedesk_tickets_tenant_status_idx
    ON servicedesk.tickets (tenant_id, status, created_at DESC);

-- Service desk tickets: employee-scoped list (my tickets).
CREATE INDEX IF NOT EXISTS servicedesk_tickets_tenant_employee_idx
    ON servicedesk.tickets (tenant_id, employee_id, created_at DESC);

-- Onboarding cases: tenant + status list.
CREATE INDEX IF NOT EXISTS onboarding_cases_tenant_status_idx
    ON onboarding.cases (tenant_id, status, created_at DESC);

-- Performance reviews: tenant + status list.
CREATE INDEX IF NOT EXISTS perf_reviews_tenant_status_idx
    ON perf.reviews (tenant_id, status, created_at DESC);

-- Performance goals: tenant + cycle list.
CREATE INDEX IF NOT EXISTS perf_goals_tenant_cycle_idx
    ON perf.goals (tenant_id, cycle_id, created_at DESC);

-- Learning enrollments: tenant + employee list.
CREATE INDEX IF NOT EXISTS learn_enrollments_tenant_employee_idx
    ON learn.enrollments (tenant_id, employee_id, created_at DESC);

-- Documents: tenant + owner lookup (employee profile documents).
CREATE INDEX IF NOT EXISTS documents_tenant_owner_created_idx
    ON org.documents (tenant_id, owner_employee_id, updated_at DESC);

-- Platform organizations: list filters by status and db_status.
CREATE INDEX IF NOT EXISTS organizations_status_db_status_idx
    ON org.organizations (status, db_status);

-- Platform audit logs: tenant-scoped list ordered by created_at.
CREATE INDEX IF NOT EXISTS platform_audit_logs_tenant_created_idx
    ON shared.platform_audit_logs (tenant_id, created_at DESC);
