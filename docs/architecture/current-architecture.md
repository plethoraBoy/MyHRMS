# MyHRMS Current Architecture Audit

## Repository Overview

MyHRMS is an enterprise multi-tenant Human Resource Management System built as a Rust (Axum) microservices backend behind an API gateway, with a Next.js 16 frontend.

**Repository**: `https://github.com/plethoraBoy/MyHRMS.git`
**Branch**: `feat/school-health-integration`
**Working tree**: clean (prior to this change)

## Technology Stack

### Backend (Rust workspace)
- Language: Rust stable, edition 2024
- Web framework: Axum
- Async runtime: Tokio
- Database: SQLx + PostgreSQL 17
- Cache/rate limiting: Redis 7
- JWT: HS256 via jsonwebtoken
- Password hashing: Argon2id
- Migrations: `sqlx::migrate!` at service startup
- Shared crates: `hrms-common`, `hrms-database`, `hrms-security`

### Frontend (Next.js 16 App Router)
- Framework: Next.js 16
- Language: TypeScript
- Styling: Tailwind CSS
- Design system: BoardUI (`packages/ui`)
- Domain types/permissions: `packages/shared`
- Typed API client + TanStack Query hooks: `packages/api-client`
- State: Zustand stores (`apps/web/src/stores`)
- Routing: Next.js App Router under `apps/web/src/app/`

### Deployment
- Docker Compose (Postgres, Redis, gateway + 8 merged service binaries)
- Each service is an independent binary; gateway proxies by `/api/v1/<domain>` prefix
- Platform database (`hrms`) + tenant databases (one per organization)

## Existing Services (14 domain services + gateway)

| Service | Crate | Port | Schema prefix | Data owned |
|---------|-------|------|---------------|------------|
| gateway | `hrms-gateway` | 8080 | none | routing, CORS, rate limit, request id |
| auth | `hrms-auth` | 8081 | `auth.*` | users, roles, permissions, sessions, MFA, audit |
| organization | `hrms-organization` | 8082 | `org.*` | companies, departments, platform control plane |
| employee | merged into `people-workforce` | 8083 | `emp.*` | employees, employment history |
| leave | merged into `people-workforce` | 8084 | `leave.*` | leave types, balances, requests |
| notification | merged into `communications` | 8085 | `notify.*` | notifications, outbox consumer |
| attendance | merged into `people-workforce` | 8086 | `att.*` | attendance records, corrections |
| payroll | merged into `finance-payroll` | 8087 | `payroll.*` | payroll runs, payslips, components |
| recruitment | merged into `talent-hiring` | 8088 | `recruit.*` | requisitions, candidates, applications |
| performance | merged into `talent-hiring` | 8089 | `perf.*` | cycles, goals, reviews |
| learning | merged into `talent-hiring` | 8090 | `learn.*` | courses, sessions, certifications |
| expense | merged into `finance-payroll` | 8091 | `expense.*` | claims, categories |
| servicedesk | merged into `work-management` | 8092 | `servicedesk.*` | tickets, comments |
| onboarding | merged into `people-workforce` | 8093 | `onboarding.*` | templates, cases, tasks |
| projects | merged into `work-management` | 8094 | `projects.*` | projects, tasks, milestones |

Deployment merged the 14 domain services into 8 binaries:
- `auth` (8081), `organization` (8082), `people-workforce` (8083), `talent-hiring` (8088), `finance-payroll` (8087), `work-management` (8094), `communications` (8085), `gateway` (8080)

Routes are unchanged from the pre-consolidation services; the gateway routes by path prefix.

## Shared Crates

### `hrms-common` (`backend/shared/common/`)
- `ApiError` enum: Unauthorized, Forbidden, NotFound, Conflict, Validation, Locked, MfaRequired, Internal
- `ApiResult<T>`, `ApiResponse<T>`
- `PageRequest` pagination (page 1..=100, per_page 1..=200)
- `request_log` middleware, `request_timeout` middleware
- Validation helpers: `non_empty`, `valid_uuid`

### `hrms-database` (`backend/shared/database/`)
- `Db` = `sqlx::PgPool`
- `connect_with_migrations()` — applies migrations at startup
- `TenantPools` — cached per-tenant connection pools with 5s registry TTL
- `tenant_db_middleware` — swaps the request's `Db` extension to the tenant's pool based on the JWT `tid` claim
- `enqueue_event()` — transactional outbox into `shared.outbox_events`
- `map_db_error()` — PostgreSQL error codes to `ApiError`
- Module entitlement engine (`module_for_path`, `evaluate_module_entitlement`, etc.)
- Tenant database provisioning, credential encryption, server registry

### `hrms-security` (`backend/shared/security/`)
- `JwtConfig`, `Claims` (sub, tid, roles, perms, iss, exp)
- `AuthUser` extractor (from `Bearer` JWT; `EffectiveTenant` override via support grants)
- `require(user, permission)` — RBAC check returning `ApiError::Forbidden`
- `InternalAuth` — service-to-service token validation (`x-internal-token`)
- `hash_password` / `verify_password` — Argon2id

## Database Topology

### Platform database (`hrms`)
Control-plane tables: `org.tenants`, `shared.tenant_databases`, `shared.database_servers`, `shared.provisioning_jobs`, `shared.product_modules`, `shared.tenant_module_assignments`, `shared.tenant_subscription_plans`, `shared.platform_audit_logs`, `shared.support_access_grants`, etc.

### Tenant databases (one per organization)
Business tables: `org.tenants` (replica), `org.companies`, `org.departments`, `auth.*` (users, roles, permissions, user_roles, role_permissions), `emp.*`, `leave.*`, `att.*`, `payroll.*`, `recruit.*`, `perf.*`, `learn.*`, `expense.*`, `servicedesk.*`, `onboarding.*`, `projects.*`, plus shared `shared.outbox_events`, `shared.audit_logs`, `shared.idempotency_keys`.

Every tenant-owned row carries `tenant_id`; queries filter on the tenant claim from the signed JWT — never on client-supplied values.

### Migration conventions
- One ordered, forward-only SQL history in `backend/migrations/` (0001–0058)
- Applied to both platform and tenant databases by `sqlx::migrate!` at startup
- Never edit applied migrations; append new numbered files
- `docs/migrations/README.md` documents the rules

## Authentication & Tenant Resolution

1. User signs in via `/api/v1/auth/login` (tenant slug + email + password + optional TOTP)
2. JWT issued with `sub` (user id), `tid` (tenant id), `roles`, `perms`
3. Gateway proxies request; downstream service verifies JWT itself
4. `tenant_db_middleware` resolves the tenant's database pool from `claims.tid`
5. Platform tenant (`slug = "platform"`) uses the master database; other tenants use their dedicated DB
6. Tenant id is never accepted from the request body/query for user-facing endpoints

## Authorization

- Backend enforces `hrms_security::require(&user, "permission.code")` in every protected handler
- Frontend hides actions via `hasPermission()` but is never the enforcement point
- Permissions stored as JWT claims (`perms: Vec<String>`)
- Roles stored in `auth.roles`, mapped to permissions in `auth.role_permissions`
- Module entitlement gates routes by `shared.product_modules` / `shared.tenant_module_assignments`

## Existing Frontend Structure

### Routes (`apps/web/src/app/`)
- `(app)/` — authenticated tenant shell (layout + session guard)
- `(app)/employees`, `/leave`, `/attendance`, `/payroll`, ... — one folder per page
- `login/` — tenant sign-in
- `platform/` — SaaS control plane
- `sso/`, `accept-invite/`

### Navigation (`apps/web/src/lib/navigation/`)
- `items.ts` — `NAV_SECTIONS` (People, Work, Finance, Workspace), `PLATFORM_SECTIONS`
- `guards.ts` — `requiredPermission()`, `requiredRole()`, `requiresTenantWorkspace()`, `requiresPlatformWorkspace()`
- `titles.ts` — breadcrumb titles
- `visibleSectionsForWorkspace()` — filters items by permission/role/tenant/platform flags

### AppShell (`apps/web/src/components/app-shell.tsx`)
- Sidebar with collapsible groups
- Top bar with breadcrumb, global search, theme toggle, notification bell, user menu
- Mobile bottom navigation + slide drawer
- `TenantPreviewSwitcher` for platform operator support grants

### API Client (`packages/api-client/src/client.ts`)
- Singleton `api` object with typed methods for every domain
- `configureApiClient()` injects `baseUrl`, `getToken`, `onRefresh`, `onUnauthorized`, `getSupportGrant`
- `ApiError` class with `status`, `code`, `message`
- All requests go through the gateway (`NEXT_PUBLIC_API_BASE_URL`)
- Grant headers (`x-support-grant-id`, `x-support-tenant-id`) for tenant preview

### Shared Types (`packages/shared/src/types.ts`)
- `SessionUser`, `Employee`, `Company`, `Department`, `LeaveApplication`, `Page<T>`, etc.
- No School Health types exist yet

### Permissions (`packages/shared/src/permissions.ts`)
- `PERMISSIONS` object with ~50 permission codes (employee.*, leave.*, payroll.*, etc.)
- `hasPermission()`, `hasAnyPermission()`, `hasRole()` helpers
- No School Health permission codes exist yet

## Reusable Infrastructure for School Health

| Capability | Existing mechanism | Reuse approach |
|------------|-------------------|----------------|
| Authentication | auth service JWT | Reuse; no new login |
| Employee identity | `auth.users` + `emp.employees` | Reuse; no duplicate identity |
| Tenant routing | `tenant_db_middleware` + `TenantPools` | Reuse; School Health tables are tenant-scoped |
| Authorization | `require(user, permission)` | Reuse; add `school.*` permission codes |
| Audit logging | `shared.audit_logs` | Reuse; write audit events for medical actions |
| Outbox/events | `shared.outbox_events` | Reuse; emit `health.*`, `student.*`, `medicine.*` events |
| Notifications | notification service | Reuse; send alerts for low stock, expiry, follow-ups |
| API Gateway | path-prefix routing | Reuse; add `/api/v1/schools`, `/api/v1/students`, `/api/v1/health`, `/api/v1/pharmacy`, `/api/v1/reports` |
| Migrations | versioned SQL in `backend/migrations/` | Reuse; append `0059_school_core.sql` etc. |
| Pagination | `PageRequest` (1..=100, per_page 1..=200) | Reuse |
| Error envelope | `ApiError` + `ApiResponse<T>` | Reuse |
| Frontend shell | `AppShell`, sidebar, toaster | Reuse; add My Data/My Work switcher |
| API client | `packages/api-client` | Extend with School Health methods |
| Types | `packages/shared/src/types.ts` | Extend with School Health interfaces |
| Permissions | `packages/shared/src/permissions.ts` | Extend with `school.*` codes |
| OpenAPI | per-service `openapi.json`, gateway aggregate | Extend with School Health specs |

## Gap Analysis: What School Health Needs That Doesn't Exist

1. **Institution model** — distinct from HRMS `org.companies`/`org.departments`; one tenant may own multiple institutions
2. **Academic year/term/class/section model** — no academic calendar concept
3. **Student model** — distinct from `emp.employees`; students are not employees
4. **Health camp/assessment model** — no clinical screening workflow
5. **OP case/complaint model** — no outpatient case management
6. **Medicine/stock/batch model** — no inventory or pharmacy domain
7. **School Health permissions** — `school.*` codes absent from `auth.permissions` seed
8. **My Work navigation context** — only one sidebar exists; no My Data/My Work switcher
9. **School Health frontend routes** — `/my-work/*` routes absent
10. **School Health API client methods** — absent from `packages/api-client`
11. **School Health types** — absent from `packages/shared/src/types.ts`
