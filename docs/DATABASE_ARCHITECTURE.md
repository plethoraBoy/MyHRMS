# Database architecture

2026-12-15.

## Topology

- **Platform database** `admin_hrms`: tenant registry (`org.tenants`),
  database-server registry + encrypted tenant credentials
  (`shared.database_servers`, `shared.tenant_databases`), provisioning
  jobs, migration runs, subscription plans/assignments, invoices/payments,
  product modules + features, support tickets/grants, platform settings,
  studio registry, platform audit log, incidents.
- **Tenant databases**: one dedicated PostgreSQL database per tenant
  (`<slug>_hrms`) on a registered server (local Docker in dev; self-hosted
  or cloud via provisioning providers). Holds that tenant's HR data across
  all domain schemas. Routing: signed JWT `tid` → `TenantPools` →
  `pool_for_tenant`; suspended tenants are refused, unmapped tenants fail
  closed outside explicit legacy mode.
  The default provider is `shared_postgres`: one shared PostgreSQL server
  hosts every tenant database, each with a dedicated least-privilege role and
  encrypted credentials. Dedicated servers per organization (RDS, Azure,
  GCP, self-hosted) remain a future option behind the same provider
  abstraction; they are not part of the current scope.
- **Redis**: gateway rate limiting only (with per-instance fallback).

## Schema ownership (per database, one ordered migration history)

`auth`, `org`, `emp`, `leave`, `notify`, `att`, `payroll`, `recruit`,
`perf`, `learn`, `expense`, `servicedesk`, `onboarding`, `proj`, `shared`
(outbox, idempotency, audit). Full per-migration detail:
`DATABASE_CHANGELOG.md` (0001–0054).

## Invariants

- Every tenant-owned row carries `tenant_id`; queries filter it from the
  token claim, never from request input.
- Money is `numeric` (no floats); leave balances are guarded by
  `FOR UPDATE` + constraint backstops (no-overlap, unique balances).
- Cross-entity references are validated inside the tenant at write time
  (employee create/transfer, documents, salaries, workforce).
- Migrations are additive and idempotent (`IF NOT EXISTS` / guarded
  alterations in newer files); applied versions tracked in
  `_sqlx_migrations`; tenant provisioning verifies schema before
  activation and rolls back to `failed` on error.
- Backups are per-tenant-database `pg_dump` artifacts managed from the
  platform console (retention-count enforced); restore is platform-gated.

## Row level security (pilot, migration 0080)

RLS is defense-in-depth on top of the application's `WHERE tenant_id`
predicates, never a replacement for them.

- **Scope:** ten simple tenant tables (`org.companies`, `org.locations`,
  `org.designations`, `leave.holidays`, `notify.templates`, `att.policies`,
  `proj.projects`, `learn.programs`, `expense.categories`,
  `servicedesk.categories`) have RLS enabled with one `tenant_isolation`
  policy.
- **Permissive when unset:** the policy passes every row while
  `app.tenant_id` is unset or empty, so login, background workers, the
  platform control plane and every caller that does not go through the
  request middleware behave exactly as before. When set, only that
  tenant's rows pass and `WITH CHECK` rejects writes addressed to another
  tenant.
- **Not forced:** `ENABLE`, not `FORCE`, so the table owner (the role that
  runs migrations, seeds, provisioning and tests) still bypasses RLS. The
  pilot changes no existing behaviour; it hardens the path where a
  deployment runs the application as a non-owner role.
- **Tenant context:** `tenant_db_middleware` scopes the resolved tenant as a
  task-local; the pool hooks in `shared/database/src/lib.rs` apply
  `set_config('app.tenant_id', $1, false)` on every connection acquired
  during the request and clear it otherwise. Session-scoped because
  requests borrow several pooled connections and own no transaction a
  `SET LOCAL` could live in; each acquire overwrites the value, so a
  connection never carries a previous request's tenant into the next one.
- `leave.leave_types` is excluded: platform default rows have
  `tenant_id IS NULL` and are read by every tenant, so a tenant-equality
  policy would hide them from a non-owner role.
