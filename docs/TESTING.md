# Testing

## Backend (`cd backend && cargo test --workspace`)

Unit tests (pure logic, no database):

| Crate | Covers |
|---|---|
| `hrms-security` | JWT round-trip, forged/expired token rejection, permission checks, Argon2id verify |
| `hrms-auth` (policy) | lockout after 5 failures, lock expiry |
| `hrms-leave` (policy) | working-day counting, weekend-only ranges, inverted/oversized ranges, overlap detection, approval authorization, balance year |
| `hrms-employee` (policy) | manager scoping vs HR roles |

Database-backed integration tests and API-level tests are **not yet implemented**
(they need a live PostgreSQL in CI). This is tracked, not passed.

## Frontend (`yarn workspace web typecheck && yarn workspace web build`)

TypeScript strict mode plus a production Next.js build gate every route.
Component/interaction tests and Playwright E2E are deferred until the API is
covered by integration tests (see IMPLEMENTATION_CHECKLIST.md).

## Manual end-to-end check (with the stack running)

1. Bootstrap the tenant and sign in as the administrator.
2. Create a company and a department on the Overview page.
3. Add an employee (with a login account, role Employee) and a second employee as Manager.
4. Assign the manager in the employee transfer endpoint (or create the employee under that manager).
5. Sign in as the employee, apply for leave.
6. Sign in as the manager: Approvals tab shows the request; approve it.
7. The employee's balance is reduced by the approved working days.
8. Re-submit the same request with the same Idempotency-Key: no duplicate is created.
