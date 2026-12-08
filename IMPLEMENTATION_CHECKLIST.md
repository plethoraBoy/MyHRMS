# Enterprise HRMS — Live Implementation Checklist

Scope of this build pass (agreed 2026-12-08): one **fully real vertical slice**, with
full microservices separation, not 19 shallow modules.

Working slice: `login → company/department → employee → leave application → manager
approval → balance update`, with real PostgreSQL persistence, RBAC, tenant isolation
and tests.

Legend: [ ] not started · [~] in progress · [x] working & verified · [N/A] deferred this pass

## Increment status

- [~] 0. Monorepo skeleton, Cargo workspace, compose, env template, git init
- [ ] 1. Database migrations (tenant-owned tables, roles, permissions, seed)
- [ ] 2. Shared Rust crates (common, database, security, events)
- [ ] 3. Auth service — login, JWT, /me, RBAC, tenant claim
- [ ] 4. Organization service — company + department CRUD, tenant scoped
- [ ] 5. Employee service — create/list/get/status + reporting line, tenant scoped
- [ ] 6. Leave service — balance, apply (overlap + balance validation), approve, idempotency
- [ ] 7. API gateway — routing, correlation IDs, CORS, rate limit, health
- [ ] 8. Frontend — Next.js 16 + BoardUI + TanStack Query + RHF/Zod (login, dashboard, employees, leave)
- [ ] 9. End-to-end verification against real Postgres/Redis
- [ ] 10. Documentation + deployment procedures

## Module matrix (this pass)

| Module | UI | API | DB | Business logic | Authorization | Tests | Docs |
|---|---|---|---|---|---|---|---|
| Auth / IAM | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| Organization | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| Employee management | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| Leave management | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| HR command center | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| Attendance | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] |
| Payroll | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] |
| Recruitment / onboarding / offboarding | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] |
| Performance / training / expenses | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] | [N/A] |
| Documents / notifications / approvals | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| Reporting / admin / audit | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |

[N/A] = explicitly out of scope for this pass, not silently skipped. See `docs/SCOPE.md`.
