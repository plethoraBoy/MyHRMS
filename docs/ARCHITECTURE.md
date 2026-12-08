# Architecture

```
Next.js 16 (apps/web)
        │  HTTPS + Bearer JWT
        ▼
API gateway (Rust/Axum, :8080)  ── correlation id, CORS, Redis rate limit
        │  path prefix /api/v1/<domain>
        ├──────────────┬───────────────┬──────────────┐
        ▼              ▼               ▼              ▼
   auth :8081    organization     employee        leave
   users/roles    :8082            :8083           :8084
   sessions       companies        employees       requests
                  departments      history         balances
        │              │               │              │
        └──────────────┴───────┬───────┴──────────────┘
                               ▼
                        PostgreSQL 17 (schemas: shared, auth, org, emp, leave)
                        Redis (rate limiting)
```

## Service boundaries

Each service is an independent binary with its own routes and tables; it is a
deployment unit and can be scaled, tested and released alone.

- **auth** owns `auth.*` and `shared.audit_logs` for identity events. Issues JWTs.
- **organization** owns `org.*`.
- **employee** owns `emp.*`. Calls auth (user provisioning) and organization
  (company validation) over internal HTTP with a shared internal token.
- **leave** owns `leave.*`. Calls employee for the caller's employee record, the
  manager of a request's employee, and report ids for approval scoping.
- **gateway** owns no data. It authenticates nothing itself; every downstream
  service verifies the JWT and permissions on its own.

Shared crates are limited to cross-cutting concerns: `hrms-common` (errors,
envelopes, pagination), `hrms-database` (pool, migrations, outbox helper),
`hrms-security` (JWT, password hashing, RBAC scope checks).

## Tenant isolation

- The tenant id is a signed JWT claim (`tid`). It is never accepted from the
  request body or query string for user-facing endpoints.
- Every tenant-owned table has `tenant_id NOT NULL`; every query filters it.
- Cross-entity references are validated inside the same tenant (e.g. a manager or
  department from another tenant returns 404/422).
- Internal service endpoints require `x-internal-token` and receive the tenant id
  from the calling service, not from a browser.

## Consistency and events

- Critical writes run in transactions with `SELECT … FOR UPDATE` where concurrent
  decisions could double-spend a balance (leave approval).
- Domain events are written to `shared.outbox_events` in the same transaction as
  the business change (transactional outbox). A broker consumer is deferred; the
  rows are durable and replayable.
- Idempotency keys are stored per tenant/scope and returned verbatim on retry for
  leave submission and decisions.

## Authorization

RBAC + permission checks in the backend (`require(&user, "leave.approve")`), plus
row-level scoping (tenant, manager reporting line, self). The frontend hides
actions it knows will fail, but is never the enforcement point.
