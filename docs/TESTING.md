# Testing

## Backend (`cd backend && cargo test --workspace`)

| Layer | Where | Needs PostgreSQL |
|---|---|---|
| Unit tests (JWT, Argon2id, lockout, leave math, payroll money, scope policy) | `src` modules, `#[cfg(test)]` | no |
| API / integration tests (`#[sqlx::test]`) | `backend/services/*/tests/*.rs`, `backend/shared/database/tests/` | yes |

The integration suites create disposable databases from `DATABASE_URL`, apply the real
migration history, exercise the HTTP routers, and assert tenant isolation (a tenant can
never read another tenant's rows). Without `DATABASE_URL` the database-backed tests fail
fast with an explicit message instead of silently passing.

Local run against the docker-compose database:

```powershell
$env:DATABASE_URL = "postgres://hrms:<password>@localhost:5433/hrms"
$env:JWT_SECRET = "<at least 32 bytes>"
$env:INTERNAL_SERVICE_TOKEN = "<shared internal token>"
cd backend
cargo test --workspace
```

## Backend quality gates

```bash
cargo fmt --all --check
cargo clippy --workspace --all-targets   # must be warning-free
cargo check --workspace
python scripts/api_inventory.py          # OpenAPI contracts match the routers (no drift)
```

Use `cargo test --workspace --no-fail-fast` to see every failing suite in one run
instead of stopping at the first failing test target.

When many DB-backed suites run on one machine against a shared PostgreSQL
(default `max_connections` = 100), parallel test binaries can exhaust the
connection limit and produce `PoolTimedOut` / 500 failures that are not code
regressions. Rerun the affected target with `-- --test-threads=2` (or raise
`max_connections`) to confirm.

## Frontend (`apps/web`)

```bash
yarn workspace web test        # node --test over pure aggregation/chart math
yarn workspace web typecheck   # tsc --noEmit
yarn workspace web build       # production Next.js build: every route is compiled
```

The production build is the route gate: a page with a broken import or an invalid
server/client boundary fails the build.

Playwright E2E (`apps/web/e2e/workflow.spec.ts`) drives the real API and database:
login → company/department → employee with login → leave application → HR approval →
balance update. It needs the full stack running and `E2E_ADMIN_EMAIL` /
`E2E_ADMIN_PASSWORD` (optionally `E2E_TENANT_SLUG`, `E2E_BASE_URL`). Last run against
a local customer tenant: **1 passed** (30s).

```bash
yarn workspace web test:e2e
```

## Manual end-to-end check (stack running)

1. Bootstrap the tenant and sign in as the administrator.
2. Create a company and a department.
3. Add an employee (with a login account) and a second employee as manager.
4. Sign in as the employee, apply for leave.
5. Sign in as the manager: the request appears; approve it.
6. The employee's balance drops by the approved working days.
7. Re-submit with the same `Idempotency-Key`: no duplicate is created.
8. Open the platform console as the operator: organizations, provisioning, billing,
   modules, support and audit pages all load.
