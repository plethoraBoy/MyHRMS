-- FK-supporting and hot-path indexes from the 2026-12-17 schema audit
-- (docs/audit/DATABASE_REVIEW.md section 6). Index-only: no data or behaviour
-- changes. These are non-concurrent builds inside the migration transaction,
-- like the rest of the history - run during a maintenance window on large
-- tenant databases.

-- FK child columns that only had a tenant-leading composite index. PostgreSQL
-- cannot use (tenant_id, fk_id) for a lookup on fk_id alone, so FK checks and
-- ON DELETE CASCADE seq-scanned the child table.
CREATE INDEX IF NOT EXISTS payroll_items_run_id_idx ON payroll.items (run_id);
CREATE INDEX IF NOT EXISTS expense_items_claim_id_idx ON expense.items (claim_id);
CREATE INDEX IF NOT EXISTS servicedesk_comments_ticket_id_idx ON servicedesk.comments (ticket_id);
CREATE INDEX IF NOT EXISTS onboarding_tasks_case_id_idx ON onboarding.tasks (case_id);
CREATE INDEX IF NOT EXISTS learn_sessions_course_id_idx ON learn.sessions (course_id);
CREATE INDEX IF NOT EXISTS perf_key_results_goal_id_idx ON perf.key_results (goal_id);
CREATE INDEX IF NOT EXISTS proj_tasks_project_id_idx ON proj.tasks (project_id);
CREATE INDEX IF NOT EXISTS school_op_case_treatments_case_idx
    ON school.op_case_treatments (op_case_id);
CREATE INDEX IF NOT EXISTS school_health_results_assessment_idx
    ON school.health_assessment_results (assessment_id);
CREATE INDEX IF NOT EXISTS auth_user_roles_role_idx ON auth.user_roles (role_id);
CREATE INDEX IF NOT EXISTS org_document_signature_requests_document_idx
    ON org.document_signature_requests (document_id);
CREATE INDEX IF NOT EXISTS org_workflow_instances_workflow_idx
    ON org.workflow_instances (workflow_id);
CREATE INDEX IF NOT EXISTS auth_refresh_tokens_expires_idx ON auth.refresh_tokens (expires_at);

-- Tenant-leading indexes for tables that had none.
CREATE INDEX IF NOT EXISTS perf_review_feedback_tenant_review_idx
    ON perf.review_feedback (tenant_id, review_id);
CREATE INDEX IF NOT EXISTS perf_succession_plans_tenant_candidate_idx
    ON perf.succession_plans (tenant_id, candidate_employee_id);
CREATE INDEX IF NOT EXISTS proj_milestones_tenant_project_idx
    ON proj.milestones (tenant_id, project_id);
CREATE INDEX IF NOT EXISTS org_workflow_definitions_tenant_active_idx
    ON org.workflow_definitions (tenant_id, is_active);
CREATE INDEX IF NOT EXISTS org_saved_reports_tenant_idx ON org.saved_reports (tenant_id);
CREATE INDEX IF NOT EXISTS org_dashboards_tenant_idx ON org.dashboards (tenant_id);
CREATE INDEX IF NOT EXISTS shared_outbox_events_tenant_idx
    ON shared.outbox_events (tenant_id, created_at);
