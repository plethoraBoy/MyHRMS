# Enterprise HRMS — Live Implementation Checklist

Last verified: 2026-12-08 against a live local stack (PostgreSQL 17, Redis 7, six
services, Next.js dev server) and the automated suites.

Scope: one **fully real vertical slice** with full microservice separation, plus the
centralized frontend component architecture. Remaining product modules are deferred,
not silently omitted (see `docs/SCOPE.md`).

Legend: [x] working & verified · [~] in progress · [ ] not started · [N/A] deferred

## Services (independently deployable crates)

| Service | State |
|---|---|
| API gateway | [x] routing, correlation id, CORS, Redis rate limit |
| Identity / auth | [x] login, JWT, Argon2id, lockout, MFA, audit |
| Organization | [x] companies, departments |
| Employee | [x] lifecycle, history, manager scope, login provisioning |
| Leave | [x] apply/approve, idempotency, balances, scoping |
| Attendance | [x] check-in/out, policy, corrections approval, summaries |
| Payroll | [x] components, salaries, run lifecycle, payslips, statutory config |
| Notification | [x] outbox consumer, in-app center, dead letters |
| Tenant management | [ ] currently covered by bootstrap + org schema |
| Approval workflow (standalone) | [ ] embedded in leave service |
| Audit (standalone service) | [ ] query lives in auth service |
| Attendance / payroll / recruitment / onboarding / offboarding / performance / learning / expenses / documents / HR desk / reporting / integration | [~] attendance and payroll done (API + UI); recruitment, onboarding/offboarding, performance, learning, expenses, documents, HR desk, reporting, integration pending |

## Quality gates (current)

| Gate | Result |
|---|---|
| `cargo test --workspace` | 53 tests pass (unit + PostgreSQL-backed integration) |
| `cargo clippy --workspace --all-targets -D warnings` | clean |
| `cargo fmt --check` | clean |
| `yarn workspace web typecheck` | clean |
| `yarn workspace web build` | passes, 6 routes |
| Playwright workflow E2E | passes: hire → apply leave → approve → balance update |

## Module matrix (this pass)

| Module | UI | API | DB | Business logic | Authorization | Tests | Docs |
|---|---|---|---|---|---|---|---|
| Auth / IAM / MFA | [x] | [x] | [x] | [x] | [x] | [x] unit + [x] integration + [x] E2E | [x] |
| Organization | [x] | [x] | [x] | [x] | [x] | [x] integration + [x] E2E | [x] |
| Employee management | [x] | [x] | [x] | [x] | [x] | [x] unit + [x] E2E | [x] |
| Leave management | [x] | [x] | [x] | [x] | [x] | [x] unit + [x] E2E | [x] |
| Notifications | [x] | [x] | [x] | [x] consumer | [x] recipient+tenant | [x] unit + [x] integration | [x] |
| HR command center | [x] basic | [x] | [x] | [x] aggregates | [x] | [ ] | [x] |
| Audit trail | [ ] page | [x] query | [x] | [x] | [x] | [x] integration | [x] |

## Known gaps (honest list)

- Standalone Tenant, Approval Workflow and Audit services are not split out yet.
- No email/SMS delivery channel (in-app only); no WebSocket/SSE push yet.
- Attendance, payroll, recruitment, onboarding/offboarding, performance, learning,
  expenses and documents modules are not implemented.
- No S3-compatible document storage, no Kubernetes manifests.
- Stateless JWT: logout cannot revoke a token before expiry; add a refresh-token /
  revocation store for real session management.
- Leave balances open at full annual accrual on first application; no accrual
  scheduler, carry-forward or HR adjustments.
- Frontend component tests (Vitest) are not configured; Playwright covers the main flow.
- Pagination totals are not exposed by list endpoints (prev/next UI).
- Employee provisioning is not compensated if the employee insert fails after the
  login account is created.
