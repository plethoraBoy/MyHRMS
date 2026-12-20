# Enterprise HRMS — Live Implementation Checklist

Last verified: 2026-12-12 against a live local stack (PostgreSQL 17, Redis 7, fourteen
services, Next.js dev server) and the automated suites. Platform control-plane
completion pass (A–J navigation, dashboard aggregates, platform IAM, tenant
lifecycle, billing periods/payments, audit explorer, incidents) completed on this
date; see `docs/ADMIN_IMPLEMENTATION_MATRIX.md` for the capability-by-capability
state of the control plane. Structural refactor and documentation pass completed
on 2026-12-11; see `docs/PROJECT_STRUCTURE.md`.

2026-12-17 full audit pass: see `docs/audit/` (SYSTEM_AUDIT, FEATURE_GAP_ANALYSIS,
DATABASE_REVIEW, SECURITY_REVIEW, ARCHITECTURE_REVIEW, PERFORMANCE_REVIEW,
UI_UX_REVIEW, IMPLEMENTATION_ROADMAP, IMPLEMENTATION_PROGRESS). The backend now
consists of 13 deployables; "fourteen services" below refers to the older
per-domain layout and its port assignments.

Scope: a multi-tenant HRMS across fourteen domain services behind an API gateway, a
platform control plane, and a Next.js frontend built on the in-house Daylight design system.
Remaining product modules are tracked below, not silently omitted (see `docs/SCOPE.md`).

Legend: [x] working & verified · [~] in progress · [ ] not started · [N/A] deferred

## Services (independently deployable crates)

| Service | State |
|---|---|
| API gateway | [x] routing, correlation id, CORS, Redis rate limit |
| Identity / auth | [x] login, JWT, Argon2id, lockout, MFA, audit, role + extra-permission management |
| Organization | [x] companies, departments |
| Employee | [x] lifecycle, history, manager scope, login provisioning |
| Leave | [x] apply/approve, idempotency, balances, scoping |
| Attendance | [x] check-in/out, policy, corrections approval, summaries |
| Payroll | [x] components, salaries, run lifecycle, payslips, statutory config |
| Notification | [x] outbox consumer, in-app center, dead letters |
| Recruitment | [x] requisitions, candidates, applications, stages, interviews, offers |
| Performance | [x] cycles, competencies, goals, reviews, self/manager assessment, feedback |
| Learning | [x] programs, courses, sessions, enrollment capacity, certifications |
| Expenses | [x] categories with caps, itemized claims, approvals, reimbursement |
| Service desk | [x] categories, tickets, lifecycle, assignment, public/internal comments |
| Onboarding | [x] templates, cases, task lifecycle, auto-completion, scoped self-service |
| Tenant management | [ ] currently covered by bootstrap + org schema |
| Approval workflow (standalone) | [ ] embedded in leave service |
| Audit (standalone service) | [ ] query lives in auth service |
| Documents / reporting / integration | [ ] not started |

## Quality gates (current)

| Gate | Result |
|---|---|
| `cargo test --workspace` | 155 tests pass (83 targets, unit + PostgreSQL-backed integration) — 2026-12-17 |
| `cargo clippy --workspace --all-targets -D warnings` | clean (no warnings) |
| `cargo fmt --check` | clean |
| `yarn workspace web typecheck` | clean |
| `yarn workspace web build` | passes |
| `yarn workspace web test` | 15/15 |
| Live API check through the gateway | onboarding: template/case creation, due-date offsets, auto-completion, self-service scope, 403/409/422 denials (service desk previously verified) |
| Playwright workflow E2E | passes historically: hire → apply leave → approve → balance update |

## Module matrix (this pass)

| Module | UI | API | DB | Business logic | Authorization | Tests | Docs |
|---|---|---|---|---|---|---|---|
| Auth / IAM / MFA | [x] | [x] | [x] | [x] | [x] | [x] unit + [x] integration + [x] E2E | [x] |
| Organization | [x] | [x] | [x] | [x] | [x] | [x] integration + [x] E2E | [x] |
| Employee management | [x] | [x] | [x] | [x] | [x] | [x] unit + [x] E2E | [x] |
| Leave management | [x] | [x] | [x] | [x] | [x] | [x] unit + [x] E2E | [x] |
| Notifications | [x] | [x] | [x] | [x] consumer | [x] recipient+tenant | [x] unit + [x] integration | [x] |
| HR command center | [x] basic | [x] | [x] | [x] aggregates | [x] | [ ] | [x] |
| Onboarding / offboarding | [x] | [x] | [x] | [x] lifecycle + auto-complete | [x] tenant + self scope | [x] unit + [x] integration | [x] |
| Audit trail | [ ] page | [x] query | [x] | [x] | [x] | [x] integration | [x] |

## Known gaps (honest list)

- Gap-closure pass (2026-12-14): leave holidays + working-day exclusion, pro-rated
  first-year opening balances, capped carry-forward, HR balance adjustments
  (idempotent, `leave.balance.adjust`), atomic plan seat-cap enforcement
  (advisory lock + conditional INSERT in the employee-create transaction), and a
  hardened `docker-compose.prod.yml` (gateway-only published port, org service
  non-root without the Docker socket). Clippy is clean under `-D warnings`.
  Still blocked on this machine: Docker/Kiri will not start, so the DB-backed
  suites, image builds, and live smoke could not be re-run after these changes;
  see `docs/FEATURE_MATRIX.md` for the full COMPLETE/PARTIAL/MISSING/BLOCKED
  classification. Monthly accrual scheduling/expiry, S3 document storage,
  email/SMS/push providers, SCIM, and privacy-lifecycle workflows remain
  unimplemented (not stubbed).
- API-first pass (2026-12-13): per-service OpenAPI contracts are now generated from
  the axum routers by `scripts/api_inventory.py` (verified against the routers;
  gateway aggregates them at `/openapi.json`), canonical alias routes added
  (`/organizations`, `/sessions`, `/leave/requests`, `/payroll/cycles`, employee
  history/employment/documents/separations, `/platform/api/v1/*` gateway rewrite),
  Dockerfiles carry real `HEALTHCHECK`s, compose sets the gateway's `REDIS_URL`
  (its `/readyz` was permanently 503 in Docker), and platform service-health probes
  use compose DNS names concurrently instead of `host.docker.internal` from inside
  the organization container. Service internals keep the existing `api/` + policy/
  domain layout rather than a forced folder-per-layer rename. Still missing as
  separate contract areas: standalone Location/Designation entities (designation is
  an employee field, positions live in workforce), password-reset email flow (no
  mail channel exists; authenticated change-password and invites are the recovery
  paths), and split-out Tenant/Workflow/Audit deployables (platform tenant APIs live
  in the organization service, workflow builder instances in organization, audit
  query in auth — all documented in the generated inventory).
- Standalone Tenant, Approval Workflow and Audit services are not split out yet.
- No email/SMS delivery channel (in-app only); no WebSocket/SSE push yet.
- Onboarding/offboarding is implemented; documents, reporting/analytics and integration
  modules are not. Documents need an S3-compatible storage backend first.
- No S3-compatible document storage, no Kubernetes manifests.
- Access tokens are stateless until expiry (≤15 min); logout revokes the
  refresh-token family and sessions can be listed/revoked, but an already-issued
  access token cannot be individually revoked.
- Leave balances open at full annual accrual on first application (pro-rated for
  mid-year joiners, plus capped carry-forward; monthly-accrual types open at
  carry-forward only). Monthly accrual is implemented (idempotent ledger,
  worker + API, 2026-12-17); leave expiry, half-day and encashment are not.
- Frontend unit tests use node:test (15 tests over aggregation, calendar and
  navigation math); no component/rendering tests. Playwright covers the main flow.
- Pagination totals are not exposed by list endpoints (prev/next UI).
- Employee provisioning **is** compensated: `DELETE /internal/users/{id}` in the
  auth service removes the login if the employee insert/history commit fails.
- Tenant-pool suspension latency is bounded by a 5s registry cache
  (`MAPPING_TTL`); login refusal after suspension is immediate.
- Live two-tenant + studio smoke (provisioning, isolation, suspend/reactivate,
  API/Module generation lifecycle) verified 2026-12-11 against a local
  4-service stack (gateway/auth/organization/employee) with per-tenant
  container databases; the full 14-service compose stack and Playwright E2E
  were not re-run in that pass.
- Expansion pass (2026-12-12): assets, workforce planning + contractors,
  engagement/recognition/skills/succession, benefits, travel, POSH cases,
  documents + e-sign, dynamic forms, report/dashboard builders, workflow
  builder, employee CSV import/export, leave delegation, compliance
  calendar, notification templates, company locale fields, PWA manifest,
  marketplace seeding + enable validation + manifest endpoint, and the AI
  HR suite (7 endpoints). Builders are JSON/form editors over fixed server
  datasets — not drag-and-drop canvases; document binaries live in the
  tenant DB (bytea) pending S3; external AI is optional (`AI_API_URL`).
