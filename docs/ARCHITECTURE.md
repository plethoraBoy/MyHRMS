# Architecture

```
Next.js 16 (apps/web)  ──HTTPS + Bearer JWT──▶  API gateway (Rust/Axum, :8080)
                                                  correlation id, CORS, Redis rate limit
                                                        │ path prefix /api/v1/<domain>
   ┌────────────┬────────────┬────────────┬────────────┼────────────┬─────────────┐
   ▼            ▼            ▼            ▼            ▼            ▼             ▼
  auth     organization  people-      comms      finance-     talent-      work-
 :8081       :8082      workforce   :8085       payroll     hiring     management
                          :8083                  :8087       :8088       :8094
   │            │            │            │            │            │             │
   └────────────┴────────────┴──────┬─────┴────────────┴────────────┴─────────────┘
                                   │      (also :8095–:8099: school-core, school-student,
                                   ▼       school-health, school-pharmacy, school-reporting)
                        PostgreSQL 17
                        platform DB + one logical database per tenant
                        Redis (gateway rate limiting)
```

## Service boundaries

The authoritative deployable → data-ownership table lives in
[PROJECT_STRUCTURE.md](PROJECT_STRUCTURE.md#backend-services-and-ports); the
merge mapping is in [ARCHITECTURE_CONSOLIDATION.md](ARCHITECTURE_CONSOLIDATION.md).
Thirteen deployables (eight merged HR/platform binaries, five school services
and the gateway) each own their routes and schemas; the HR domain crates are
internal library modules of the merged binaries. The gateway owns no data and
authenticates nothing itself: every downstream service verifies the JWT and
permissions on its own.

Cross-service reads go through internal HTTP endpoints protected by
`x-internal-token` (for example employee → auth for account provisioning,
leave → employee for reporting lines). Services never query each other's
tables.

Shared crates are limited to cross-cutting concerns:

- `hrms-common` — `ApiError`, `ApiResponse`, pagination, validation helpers.
- `hrms-database` — pool, migrations, outbox helper, tenant routing,
  provisioning, credential encryption, `map_db_error`.
- `hrms-security` — JWT issue/verify, `AuthUser`, RBAC scope checks, Argon2id.

## Database topology

- **Platform database** (`admin_hrms` in production naming): tenant registry,
  database/server registry, provisioning jobs and migration runs, subscriptions,
  plans, invoices, product modules and assignments, support records, platform
  settings, the service/API registry and platform audit logs.
- **Tenant databases**: one dedicated PostgreSQL database per organization,
  holding that tenant's HR data (employees, attendance, leave, payroll,
  recruitment, performance, learning, expenses, service desk, onboarding,
  workflows, tenant audit and outbox).

Both database classes are created from the same ordered migration history, so
the schema shape is identical; what differs is which rows live where. The
platform DB holds the registry; a tenant DB holds one tenant's business data.
`TenantPools` resolves a tenant's server per request from the signed tenant id.
A failed or suspended server is refused, never silently replaced by another
tenant's database.

## Tenant isolation

- The tenant id is a signed JWT claim (`tid`). It is never accepted from the
  request body or query string for user-facing endpoints.
- Every tenant-owned table has `tenant_id NOT NULL`; every query filters it.
- Cross-entity references are validated inside the same tenant (a manager or
  department from another tenant returns 404/422).
- Internal service endpoints require `x-internal-token` and receive the tenant
  id from the calling service, not from a browser.
- Platform endpoints additionally require the caller to be a `super_admin`
  *of the platform tenant*, checked against `org.tenants`.
- Support access to a tenant requires an explicit, time-limited grant; the
  effective tenant is set by middleware, never by request input.

## Consistency and events

- Critical writes run in transactions with `SELECT … FOR UPDATE` where
  concurrent decisions could double-spend a balance (leave approval, payroll).
- Domain events are written to `shared.outbox_events` in the same transaction
  as the business change (transactional outbox). The notification service
  consumes the outbox idempotently and dead-letters poison events.
- Idempotency keys are stored per tenant/scope and returned verbatim on retry
  for leave submission and decisions.

## Frontend architecture

`apps/web` owns routes, domain modules and the session store. `packages/ui`
owns BoardUI primitives and HRMS patterns. `packages/shared` owns domain types,
permission codes and formatters. `packages/api-client` owns the typed gateway
client and TanStack Query hooks. Details: [FRONTEND_GUIDELINES.md](FRONTEND_GUIDELINES.md).

## Authorization

RBAC + permission checks in the backend (`require(&user, "leave.approve")`),
plus row-level scoping (tenant, manager reporting line, self). The frontend
hides actions it knows will fail, but is never the enforcement point. See
[AUTHORIZATION.md](AUTHORIZATION.md).
