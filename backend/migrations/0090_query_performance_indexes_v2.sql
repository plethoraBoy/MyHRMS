-- Query-performance indexes, verified against the hot queries and the
-- indexes already present in 0001-0088.
--
-- This replaces 089_query_performance_indexes_v2.sql, which never applied
-- successfully anywhere (its transaction rolled back): it referenced
-- tables/columns that do not exist (leave.leave_applications,
-- attendance.attendance_records, attendance.attendance_corrections,
-- payroll.runs.year/month, org.organizations.db_status,
-- shared.platform_audit_logs.tenant_id) and mostly duplicated indexes
-- that already exist (0001 leave_requests/ employees status, 0004 att.*,
-- 0007 perf.*, 0008 learn.enrollments, 0009 expense.claims,
-- 0010 servicedesk.tickets, 0011 onboarding.cases, 0046
-- platform_audit_logs, 0048 org.tenants, 0065 documents owner).
-- Index-only: no data or behaviour changes.

-- Employee list: default ordering is ORDER BY employee_number
-- (employee/src/api/employees.rs); tenant-leading btree avoids the sort.
-- (The trigram index from 0065 only serves the ILIKE search.)
CREATE INDEX IF NOT EXISTS employees_tenant_number_idx
    ON emp.employees (tenant_id, employee_number);

-- Leave: employee-scoped list ("my leave") sorts by created_at DESC;
-- the existing tenant+employee index ends at start_date/end_date.
CREATE INDEX IF NOT EXISTS leave_requests_tenant_employee_created_idx
    ON leave.leave_requests (tenant_id, employee_id, created_at DESC);

-- Payroll runs: list filters by tenant and joins periods on period_id
-- (payroll/src/api/runs.rs); runs previously had no index at all.
CREATE INDEX IF NOT EXISTS payroll_runs_tenant_period_idx
    ON payroll.runs (tenant_id, period_id);

-- Performance goals: cycle-scoped lists; the existing index leads with
-- employee_id, so (tenant_id, cycle_id) lookups could not use it as a prefix.
CREATE INDEX IF NOT EXISTS perf_goals_tenant_cycle_created_idx
    ON perf.goals (tenant_id, cycle_id, created_at DESC);
