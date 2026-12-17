# Architecture consolidation (16 → 8 deployables)

## Target (implemented)

| # | Deployable | Port | Owns |
|---|-----------|------|------|
| 1 | gateway | 8080 | Routing, rate limit, OpenAPI aggregation. No business logic. |
| 2 | auth (identity-access) | 8081 | AuthN/Z, sessions, MFA, SSO, tokens, roles/permissions (`auth.*`). |
| 3 | organization (platform control plane) | 8082 | Tenant lifecycle/provisioning, shared-server registry, billing/subscriptions, marketplace, platform settings/audit, support grants; shared cross-domain tenant services (AI, forms/workflows/reports builders). |
| 4 | people-workforce | 8083 | employee, leave, attendance, onboarding, workforce positions/contractors, locations/designations. |
| 5 | talent-hiring | 8088 | recruitment, performance, learning. |
| 6 | finance-payroll | 8087 | payroll, expense. |
| 7 | work-management | 8094 | projects, servicedesk, assets, documents. |
| 8 | communications | 8085 | notification, connect (E2EE mail/chat). |

Infra: PostgreSQL (one server: `admin_hrms` platform DB + one logical DB per
tenant, dedicated role per tenant), Redis.

## Merge mapping

employee/leave/attendance/onboarding → people-workforce;
recruitment/performance/learning → talent-hiring;
payroll/expense → finance-payroll;
projects/servicedesk → work-management;
notification/connect → communications.
Organization-extracted: workforce+locations/designations → people-workforce;
assets+documents → work-management. Domain crates remain as internal library
modules (`api::domain_router`); handlers, permissions, and DB schemas unchanged.

## API compatibility

All public paths unchanged; gateway prefixes identical, upstreams repointed.
436 OpenAPI operations before and after (`scripts/api_inventory.py --write`,
no drift). Aggregate at gateway `/openapi.json` includes merged-crate specs.

## Database ownership

Unchanged: one server; `admin_hrms` = platform control plane (no tenant
business content); `<slug>_tenant_hrms` per tenant via `shared_postgres` provisioning
default. Domain tables keep their existing schemas (see git history /
FEATURE_MATRIX). No migration was added for consolidation. Rollback =
redeploy prior images, schema untouched (docs/implementation guides removed
in cleanup; rollback is redeploy-only).

## Security fixes landed with consolidation

- Tenant pool revalidation now replaces stale pools (registry changes take effect).
- `connect` entitlement mapping added (was fail-closed 403 for tenants).
- `platform.*` permissions never listed to tenant callers.
- Shared provisioning reuses the single server registry row; decommission
  purge drops the tenant database and never marks the shared server row.

## Verification (executed)

- Clippy `-D warnings` clean: 13 domain libs, 5 merged binaries, organization,
  gateway, hrms-database.
- Tests: hrms-connect 3/3, hrms-database lib 8/8, tenant_pools 4/4 (needs
  DATABASE_URL), hrms-projects 3/3. Web typecheck clean.
- Live gateway smoke: health on all merged ports; list endpoints 200 for
  employees, leave, locations, workforce, payroll cycles, projects, assets,
  documents, connect, notifications; per-domain + merged OpenAPI 200;
  aggregate contains all paths, no unavailable services.
- Images: gateway 43MB, communications 43.3MB, finance-payroll 46.1MB,
  work-management 46.3MB, talent-hiring 46.9MB, people-workforce 48MB,
  auth 45.7MB, organization 57.9MB.

## Remaining issues

1. `EMPLOYEE_URL` HTTP self-calls remain in 9 modules (leave, attendance,
   onboarding, payroll, expense, performance, learning, servicedesk);
   replace with direct employee-library queries.
2. AI/forms/workflows/reports/POSH remain hosted by the platform service
   (cross-domain shared services); per-domain extraction is follow-up.
3. Domain library dirs keep pre-consolidation names (internal modules).
4. Connect limits and provider-blocked items: see MYHRMS_CONNECT.md and
   FEATURE_MATRIX.md.
