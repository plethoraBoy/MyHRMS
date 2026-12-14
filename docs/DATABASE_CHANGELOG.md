# Database changelog

Generated 2026-12-15 from `backend/migrations/`. One ordered history is
applied to the platform database and every tenant database (`sqlx::migrate!`);
applied versions are recorded in `_sqlx_migrations`.

| Migration | First line |
|---|---|
| `0001_init.sql` | Enterprise HRMS initial schema. |
| `0002_notifications.sql` | Notification service schema. Owns its data; reads the shared outbox only |
| `0003_mfa.sql` |  |
| `0004_attendance.sql` | Attendance service schema. Owns att.*; references employees/users by id |
| `0005_payroll.sql` | Payroll service schema. Owns payroll.*; references employees/users by id only. |
| `0006_recruitment.sql` | Recruitment / ATS schema. Owns recruit.*; references other domains by id only. |
| `0007_performance.sql` | Performance management schema. Owns perf.*; references employees/users by id only. |
| `0008_learning.sql` | Learning management schema. Owns learn.*; references employees/users by id only. |
| `0009_expenses.sql` | Expense management schema. Owns expense.*; references employees/users by id only. |
| `0010_servicedesk.sql` | HR service desk schema. Owns servicedesk.*; references employees/users by id only. |
| `0011_onboarding.sql` | Onboarding / offboarding checklists. Owns onboarding.*; references employees/users by id only. |
| `0012_access.sql` | Per-user extra permissions on top of role defaults, plus the access-management |
| `0013_shared_functions.sql` | Reusable database functions for tenant-safe operations. |
| `0014_tenant_registry.sql` | Platform control-plane registry for tenant database mappings. |
| `0015_effective_permissions.sql` | Reusable permission resolution: role defaults UNION per-user extra grants. |
| `0016_refresh_tokens.sql` | Rotating refresh tokens: only the SHA-256 hash is stored; the token is |
| `0017_provisioning_jobs.sql` | Provisioning job history and tenant migration runs (platform database). |
| `0018_database_servers.sql` | Dedicated PostgreSQL server per organisation (one organisation = one server). |
| `0019_billing_modules.sql` | Billing ledger and product module registry (platform database only). |
| `0020_support.sql` | Platform support tickets and notices (control plane only). |
| `0021_platform_settings.sql` | Platform settings (control plane). Values are non-secret configuration; |
| `0022_support_access_grants.sql` | Time-limited, reason-based tenant support access grants (control plane). |
| `0023_platform_studio.sql` | MyHRMSAdmin product control plane: module/API/service/feature definitions. |
| `0024_schema_designer.sql` | MyHRMSAdmin Database Schema Designer (control plane metadata only). |
| `0025_release_validation.sql` | Release validation evidence for generated module scaffolding. |
| `0026_billing_catalog.sql` | Subscription plan catalogue and entitlement source tracking. |
| `0027_entitlement_defaults.sql` | Existing tenants keep full access; new tenants get the standard plan. |
| `0028_integrations.sql` | Developer tools: integration registry and signed webhook delivery log. |
| `0029_module_lifecycle_stages.sql` | Expand the module lifecycle to the controlled release sequence: |
| `0030_api_generated_artifacts.sql` | API Studio generation: record the artifacts produced for a definition and |
| `0031_assets_workforce.sql` | Asset & IT inventory, workforce planning (positions/budgets) and |
| `0032_engagement_talent.sql` | Employee engagement & recognition, employee skills, and succession plans. |
| `0033_benefits_travel.sql` | Benefits administration (payroll-owned) and travel requests (expense-owned). |
| `0034_posh_documents_ai.sql` | POSH confidential cases (service-desk owned), tenant document management |
| `0035_leave_delegations.sql` | Approval delegation for leave: a manager (delegator) can temporarily hand |
| `0036_builders.sql` | No-code builders: dynamic forms, saved reports & dashboards (over fixed, |
| `0037_marketplace_modules.sql` | Register the expansion modules in the platform marketplace registry. |
| `0038_locale_templates.sql` | Locale/timezone/currency on companies, and notification templates |
| `0039_document_templates.sql` | Document templates: reusable {placeholder} letter/document bodies that HR |
| `0040_ai_workflow_tenant_config.sql` | AI tenant configuration + usage metering basis (audit_logs already holds |
| `0041_features_module_requests.sql` | Feature-level entitlement wiring + tenant module requests. |
| `0042_plan_defaults.sql` | Consistent plan catalogue defaults. Existing tenants keep their explicitly |
| `0043_account_preferences.sql` | Per-user account profile fields (Settings > Account) and notification |
| `0044_dead_letter_dedupe.sql` | One dead letter per event: a retried event that fails again must update the |
| `0045_leave_no_overlap.sql` | Backstop for the application-level overlap check: two concurrent requests |
| `0046_platform_control_plane.sql` | Platform control-plane completion: permission catalogue, tenant lifecycle |
| `0047_master_guards.sql` | 0047: accidental-delete guards for the tenant registry and super admins. |
| `0048_tenant_profile_and_invites.sql` | Tenant profile/configuration fields edited from the control plane. |
| `0049_sso.sql` | 0049: OIDC single sign-on. (Numbered after 0048 tenant-profile, which was |
| `0050_session_idle.sql` | 0050: idle session expiry. |
| `0051_role_labels.sql` | 0051: optional display label for roles. (0050 was taken by session-idle |
| `0052_leave_holidays_accrual.sql` | Leave holidays, carry-forward configuration, and the permissions that |
| `0053_dead_letter_tenant.sql` | Tenant-scope dead letters so replay is tenant-authorized: previously a |
