# Feature gap analysis

2026-12-17. Classified by verified evidence: UI + API + schema + authorization +
tests. COMPLETE = implemented and test-verified · PARTIAL = core implemented,
named gaps · MISSING = absent · BROKEN = implemented but not working · NEEDS
IMPROVEMENT = works but below standard.

## Platform (MyHRMSAdmin)

| Capability | Class | Evidence / gap |
|---|---|---|
| Platform dashboard aggregates, incidents, service health | COMPLETE | `organization/src/api/control_plane.rs`; `apps/web/src/modules/platform` |
| Tenant lifecycle: create → provision → suspend → reactivate → decommission | COMPLETE | platform matrix; lifecycle states migration 0046 |
| Provisioning retry, jobs, migration runs | COMPLETE | `shared/provisioning_jobs`, platform pages |
| Billing: plans, subscriptions, invoices, payments (manual) | COMPLETE | payment-provider webhooks BLOCKED (no credentials) |
| Refunds/adjustments, tax config | PARTIAL / MISSING | payment status column exists; no endpoints; no tax config |
| Module catalogue, assignments, requests, Studio | COMPLETE | feature toggles UI exists per addendum |
| Platform IAM: admins, roles, invites, sessions, last-super-admin guard | COMPLETE | mandatory-MFA policy MISSING |
| Platform audit explorer + CSV export | COMPLETE | |
| Support tickets, access grants (scoped, expiring, audited) | COMPLETE | SLA automation PARTIAL |
| Monitoring: health, jobs, DB stats | COMPLETE | log search, CPU/memory MISSING; API latency PARTIAL |
| Platform settings | COMPLETE | provider configs BLOCKED |

## HR core (tenant workspace)

| Capability | Class | Evidence / gap |
|---|---|---|
| Auth, JWT, refresh rotation + reuse detection, lockout, MFA, SSO | COMPLETE | auth 12 integration tests; SSO config-gated |
| RBAC, extra permissions, grant guard | COMPLETE | |
| Organization masters: companies, departments, locations, designations, positions | COMPLETE | locations/designations gateway route was BROKEN → fixed |
| Employee lifecycle, history, transfer, separation, import/export, custom fields, bulk ops | COMPLETE | 3 integration suites |
| Leave: apply/approve/cancel, balances, holidays, working days, carry-forward, HR adjustments, delegation | PARTIAL | daily operations complete; **monthly accrual and half-day leave added 2026-12-17/18** (idempotent ledger, per-type cap, worker + API; single-day half-day counts 0.5 with UI). Still missing: expiry, partial-day on multi-day ranges, encashment, multi-level chains |
| Attendance: check-in/out, policy, corrections, summaries | PARTIAL | overtime is now computed per day in the monthly summary (2026-12-18). Still missing: shift rosters, timesheets, overtime approval/rates |
| Payroll: components, salaries, runs (process/approve/finalize/reverse), payslips, benefits, statutory config | PARTIAL | no country statutory engines, no bank/accounting exports (a CSV register per run was added 2026-12-18), no reconciliation; maker-checker present via separate permissions. Payslip generation was broken at runtime (period year bound to employee_id) and is fixed. |
| Recruitment: requisitions, candidates, stages, interviews, offers | COMPLETE | no external job-board publishing |
| Performance: cycles, goals, competencies, reviews, feedback, engagement, skills, succession | COMPLETE | |
| Learning: programs, courses, sessions, enrollments, certifications | COMPLETE | |
| Expenses + travel | COMPLETE | |
| Service desk + POSH (committee-only) | COMPLETE | |
| Onboarding/offboarding templates and cases | COMPLETE | exit workflow PARTIAL (assets recovery tasks exist in onboarding) |
| Notifications: outbox, in-app center, templates, preferences, dead letters + replay | PARTIAL | email/SMS/push providers MISSING (BLOCKED on credentials); preferences not consulted by worker |
| Documents: upload/version/templates/e-sign | PARTIAL | bytea storage; no S3, signed URLs, malware scan, retention |
| Reports/dashboards/forms/workflow builders | PARTIAL | JSON editors over fixed datasets; no visual designer, parallel approvals, SLA timers (SLA-overdue escalation exists), scheduled reports, Excel/PDF export |
| Workflows: definitions, instances, step events, escalation | PARTIAL | no retry policy/dead-letter management/version rollback |
| AI suite (7 endpoints) | PARTIAL | optional provider; no usage limits UI; human approval model |
| Connect (E2EE mail/chat) | PARTIAL | meetings intentionally disabled; unit tests only |
| Projects, assets, workforce planning, benefits, travel, engagement, recognition | PARTIAL | implemented; thin or absent integration tests |

## Enterprise onboarding (master prompt phase 4)

| Capability | Class | Evidence |
|---|---|---|
| Guided tenant setup wizard (9 steps, resumable, idempotent, completion tracking) | **PARTIAL** (added 2026-12-17) | `/setup` page: 9 steps with live completion detection (companies, departments/locations/designations, employees, attendance policy, access users) and persisted review flags for leave/payroll/import (`setup.reviewed.*` in `org.tenant_settings`); progress bar, final review, dashboard progress card. Steps link to the existing configuration pages rather than embedding inline forms; CSV import preview remains on `/employees`. |

## School Health

| Capability | Class | Evidence |
|---|---|---|
| Institutions, academic structure | PARTIAL | implemented; first integration test added this pass |
| Students, enrollments, guardians, import | PARTIAL | implemented; first integration test added this pass (lifecycle, guardians, isolation) |
| Health camps, assessments, OP cases | PARTIAL | implemented; unit test + integration test added this pass (camp lifecycle, assessment types, complaint categories, OP cases, isolation) |
| Pharmacy stock | PARTIAL | implemented; integration test added, which found and fixed real receipt bugs (auto batch stayed at 0; a second batch-less receipt violated the batch-number unique) and a batch-referencing adjustment that never moved the batch. A read-only reconciliation report (`/pharmacy/stock/reconciliation`) now surfaces any balance/batch/ledger divergence. No DB-level sync trigger. |
| Reports + export | PARTIAL | implemented; integration test added this pass (report reads, export lifecycle, validation, isolation, proxy auth); 0 tests before |
| OpenAPI | COMPLETE (2026-12-17) | generated by `scripts/api_inventory.py` and served from `openapi.rs` (hand-written specs replaced) |

## Integrations (master prompt phase 7)

| Capability | Class |
|---|---|
| OIDC SSO (Google/Entra/Okta-compatible) | COMPLETE (config-gated) |
| Outbound webhooks (signed, SSRF-safe, delivery log) | COMPLETE |
| SMTP/SES email, SMS, web push | MISSING (no provider configured; nothing faked) |
| SCIM 2.0, SAML, SAP/Oracle/ERP adapters | MISSING |
| Integration health status | PARTIAL (deliveries table + studio UI) |

## Security & compliance

| Capability | Class | Evidence |
|---|---|---|
| Argon2id, JWT validation, internal token, tenant isolation, audit | COMPLETE | SECURITY_REVIEW.md |
| MFA + recovery codes, session management | COMPLETE | |
| Mandatory-MFA policy, suspicious-login detection | MISSING / PARTIAL | |
| Data masking, consent, retention, legal hold, DPDP/GDPR request workflows | MISSING | documented as deferred |
| Cross-tenant security tests | PARTIAL | `scripts/cross-tenant-smoke.ps1` exists; some integration tests assert cross-tenant denials |

## Testing

| Suite | State |
|---|---|
| Rust: 129+ tests across 20 crates; school services and merged shells effectively untested | PARTIAL |
| Frontend unit (node:test) 15 tests | PARTIAL |
| Playwright E2E: 1 spec (hire → leave → approve) | PARTIAL; not in CI |

## Priority summary for next increments

1. School services: OpenAPI generation + API tests (highest risk of silent regressions).
2. Setup wizard (composes existing APIs; big onboarding value).
3. Workflow engine depth (parallel approvals, retries, dead-letter management).
4. Email/SMS provider abstraction (needs credentials to verify; implement adapters now).
5. DB integrity migrations from DATABASE_REVIEW.md.
6. Privacy lifecycle workflows.
