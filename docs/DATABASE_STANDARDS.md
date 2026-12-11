# Database standards

PostgreSQL 17, accessed with SQLx. Two classes of database exist and they must
never be confused.

## Ownership

| Database | Holds | Never holds |
|---|---|---|
| Platform (`admin_hrms`) | tenant registry, database/server registry, provisioning jobs and migration runs, subscription plans and tenant subscriptions, invoices, product modules and assignments, support tickets/grants, platform settings, service/API registry, platform audit | tenant HR records |
| Tenant (one per organization) | employees, departments, attendance, leave, payroll, recruitment, performance, learning, expenses, service desk, onboarding, tenant workflows, tenant audit and outbox | the tenant registry or other tenants' data |

Both are created from the same migration history, so the schema is identical;
the data placement differs. The tenant id always comes from the signed JWT, and
`TenantPools` resolves the tenant's own server for each request.

## Schema layout

- `shared.*` cross-cutting tables (outbox, audit, idempotency, platform control-plane tables).
- `auth.*`, `org.*`, `emp.*`, `leave.*`, `att.*`, `payroll.*`, `recruit.*`,
  `perf.*`, `learn.*`, `expense.*`, `servicedesk.*`, `onboarding.*`, `notify.*`
  are owned by their service.

## Conventions

- snake_case names; plural tables; singular columns.
- Primary key `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`.
- Foreign keys named `<entity>_id`, with an explicit `ON DELETE` action.
- Every tenant-owned table has `tenant_id uuid NOT NULL` and an index that leads
  with it when queries filter by tenant.
- `created_at timestamptz NOT NULL DEFAULT now()`; `updated_at` where rows mutate.
- Soft deletion only where the product needs history; otherwise explicit status.
- Money is `NUMERIC` (exact decimals), never floating point.
- Enums are checked text or lookup tables, not magic integers.
- Unique constraints express real business rules (e.g. one attendance row per
  employee per day).
- Transactions for multi-statement writes; `SELECT … FOR UPDATE` for contended balances.

## Access

- Services use the pool from `hrms-database`; tenant requests use the routed tenant pool.
- Least-privilege tenant role per database (provisioned automatically).
- No frontend code ever sees a connection string.
- Schema changes only through migrations; never edit a live database by hand.

## Verification

- `#[sqlx::test]` applies the real migrations to a disposable database.
- Referential integrity and index expectations are asserted in service tests.
- Platform/tenant ownership is reviewed whenever a `shared.*` table is added.
