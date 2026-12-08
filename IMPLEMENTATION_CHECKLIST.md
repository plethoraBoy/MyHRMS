# Enterprise HRMS — Live Implementation Checklist

Last verified: 2026-12-08 against a live local stack (PostgreSQL 17, Redis 7, all five
services, Next.js dev server).

Scope of this build pass: one **fully real vertical slice** with full microservice
separation, plus the centralized frontend component architecture. The remaining
modules from the product specification are deferred, not silently omitted
(see `docs/SCOPE.md`).

Legend: [x] working & verified · [~] in progress · [ ] not started · [N/A] deferred

## Verified milestones

- [x] 0. Monorepo skeleton, Cargo workspace, docker-compose, env template
- [x] 1. Database migrations (tenant-owned tables, roles, permissions, seed)
- [x] 2. Shared Rust crates (common, database, security)
- [x] 3. Auth service — Argon2id login, JWT, lockout, bootstrap, audit
- [x] 4. Organization service — company + department management
- [x] 5. Employee service — create/list/filter/detail/status/transfer + history,
      login provisioning, manager scoping
- [x] 6. Leave service — balances, apply (overlap + balance validation), approve/reject,
      idempotency, approval history, scope enforcement
- [x] 7. API gateway — routing, correlation IDs, CORS allowlist, Redis rate limit
- [x] 8. Frontend architecture:
  - [x] `packages/shared`, `packages/api-client`, `packages/ui` pattern library
  - [x] `apps/web/src/app` thin routes + `src/modules/<domain>` views
  - [x] BoardUI design system, Tailwind v4, light/dark tokens
  - [x] Login, overview dashboard, employee directory, leave workspace
- [x] 9. End-to-end verification against the live stack:
  - login through the gateway, RBAC claims, wrong password 401, no token 401
  - company/department creation
  - employee + manager creation with provisioned logins
  - leave apply (3 working days), idempotent replay, self-approval 403
  - manager approval, balance 18 → 15
  - employee cannot read another employee's balance (403)
  - manager sees only direct reports; admin sees tenant
- [x] 10. Documentation: architecture, API, authorization, deployment, testing,
      frontend architecture, scope

## Quality gates (current)

| Gate | Result |
|---|---|
| `cargo test --workspace` | 15 tests pass |
| `cargo clippy --workspace --all-targets -D warnings` | clean |
| `cargo fmt --check` | clean |
| `yarn workspace web typecheck` | clean |
| `yarn workspace web build` | passes, 5 routes |

## Module matrix (this pass)

| Module | UI | API | DB | Business logic | Authorization | Tests | Docs |
|---|---|---|---|---|---|---|---|
| Auth / IAM | [x] | [x] | [x] | [x] | [x] | [x] unit + [x] E2E | [x] |
| Organization | [x] | [x] | [x] | [x] | [x] | [x] E2E | [x] |
| Employee management | [x] | [x] | [x] | [x] | [x] | [x] unit + [x] E2E | [x] |
| Leave management | [x] | [x] | [x] | [x] | [x] | [x] unit + [x] E2E | [x] |
| HR command center | [x] basic | [x] | [x] | [x] aggregates | [x] | [ ] | [x] |
| Audit trail | [ ] page | [x] query | [x] | [x] | [x] | [ ] | [x] |
| Attendance | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] |
| Payroll | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] |
| Recruitment / onboarding / offboarding | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] |
| Performance / learning / expenses | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] |
| Documents / notifications / approvals engine | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] |
| Reporting / administration | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] |

## Known gaps (honest list)

- No database-backed integration tests in CI yet (unit + live manual E2E only).
- Frontend component tests and Playwright E2E not yet configured.
- Pagination totals are not exposed by list endpoints (prev/next UI).
- Stateless JWT logout cannot revoke tokens before expiry.
- No MFA/SSO, file storage, broker consumer, or Kubernetes manifests.
- Leave accrual scheduler, holiday calendar and HR balance adjustments pending.
