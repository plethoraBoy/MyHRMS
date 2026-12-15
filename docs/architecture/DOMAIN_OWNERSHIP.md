# Domain ownership

One owner per entity; schema namespaces unchanged by consolidation.

| Domain | Owner deployable | DB schema/table area |
|---|---|---|
| Identity, sessions, roles, permissions | identity-access (`auth`) | `auth.*` |
| Tenants, provisioning, billing, subscriptions, marketplace | platform-control-plane (`organization`) | `org.tenants`, `shared.tenant_*`, `shared.database_servers`, `shared.subscription_*`, `shared.product_modules` |
| Companies, departments, locations, designations | people-workforce | `org.companies/departments/locations/designations` (tables unchanged; handlers extracted from organization service) |
| Employees, employment history | people-workforce | `emp.*` |
| Leave, holidays, balances | people-workforce | `leave.*` (existing schemas) |
| Attendance | people-workforce | `att.*` (existing schemas) |
| Onboarding checklists/templates | people-workforce | `onb.*` (existing schemas) |
| Workforce positions, contractors | people-workforce | `org.positions`, contractor tables (existing) |
| Recruitment/ATS | talent-hiring | `rec.*` (existing schemas) |
| Performance/goals | talent-hiring | `perf.*` (existing schemas) |
| Learning/courses | talent-hiring | `lrn.*` (existing schemas) |
| Payroll, payslips, statutory | finance-payroll | `pay.*` (existing schemas) |
| Expenses, travel, benefits | finance-payroll | `exp.*` etc. (existing schemas) |
| Projects/tasks/milestones | work-management | `proj.*` |
| Service desk tickets/SLA | work-management | `sd.*` (existing schemas) |
| Assets | work-management | `org.assets*` (tables unchanged; handlers extracted) |
| Documents/signatures | work-management | `org.documents*` (tables unchanged; handlers extracted) |
| Notifications/delivery | communications | `ntf.*` (existing schemas) |
| Connect E2EE mail/chat | communications | `connect.*` (migration 0058) |
| AI assistants, forms, workflow/report builders | platform-control-plane (shared) | `org.ai_*`, builder tables (existing) — extraction follow-up, see REMAINING_ISSUES |
| POSH/confidential cases | platform-control-plane (existing location) | Existing tables/permissions unchanged; restricted permissions retained |

Tenant isolation is unchanged: tenant context comes from signed JWT `tid`,
tenant pools resolve per-tenant databases server-side
(`hrms_database::TenantPools`), platform DB holds no tenant business content.
