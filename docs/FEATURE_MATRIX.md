# Feature verification matrix

Phase-0 reassessment (2026-12-14). Classification is by verified end-to-end
behavior (UI + API + schema + authorization + tests), not by the mere presence
of a page, endpoint or table.

- **COMPLETE** — implemented and verified by automated tests in this audit.
- **PARTIAL** — implemented core, with named gaps below.
- **MISSING** — genuinely absent.
- **BLOCKED** — needs an external provider/credential or a working Docker host
  to verify (see the last section).

| Capability | Status | Evidence / gap |
|---|---|---|
| Authentication, JWT sessions, refresh rotation + reuse detection, lockout | COMPLETE | `auth_api` suite (incl. theft-replay family revocation) |
| MFA (TOTP + recovery codes), SSO (OIDC) | COMPLETE | `auth_api` MFA tests; SSO config-gated |
| RBAC + per-user extra permissions + tenant/platform roles | COMPLETE | access-management tests; grant guard (cannot hand out a permission you lack) |
| Organization: companies, departments (hierarchy), settings, modules | COMPLETE | `organization_api` incl. canonical `/organizations` routes |
| Employee lifecycle, history, transfer, separation, import/export, custom fields, manager scope | COMPLETE | `employee_api` + `bulk_api` |
| Platform tenants: provisioning, suspend/reactivate, decommission, backup/restore, tenant admins | COMPLETE | `organization_api` (real tenant-database provisioning test) |
| Subscriptions, billing plans/invoices/payments, module assignments + entitlements | COMPLETE | organization/platform suites; lifecycle worker |
| Attendance: check-in/out, policy, corrections + approval, summary | PARTIAL | No shift-roster entities, timesheets, or overtime calculation; shift start/end are policy times only |
| Leave: apply/approve/cancel, delegation, balances, idempotency | PARTIAL | Holidays, pro-rated first-year opening, capped carry-forward and HR adjustments added 2026-12-14 (unit-tested policy; DB suite blocked). No monthly accrual scheduler, expiry, half-day/partial-day, encashment, or multi-level approval chains |
| Payroll: components, salaries, runs (process/approve/finalize/reverse), payslips, benefits | PARTIAL | Statutory values are configuration, not country engines; no reconciliation or payroll exports beyond payslip reads |
| Recruitment: requisitions, candidates, pipeline stages, interviews, offers | COMPLETE | `recruitment_api` (core pipeline; no external job-board publishing) |
| Performance: cycles, goals, reviews, competencies, engagement, skills, succession | COMPLETE | `performance_api` |
| Learning: programs, courses, sessions, enrollment capacity, certifications | COMPLETE | `learning_api` |
| Expenses + travel: categories with caps, claims, approvals, reimbursement | COMPLETE | `expense_api` |
| Service desk + confidential POSH cases (committee-only permissions) | COMPLETE | `servicedesk_api`; POSH grants are not seeded to tenant admins |
| Onboarding: templates, cases, task lifecycle, auto-completion | COMPLETE | `onboarding_api` |
| Notifications: outbox consumer, in-app center, preferences, templates, dead letters + replay | PARTIAL | In-app only. No email/SMS/push/SSE providers (none configured; nothing is faked) |
| Documents: upload/version/download, templates, e-signature requests | PARTIAL | Binaries stored as `bytea` in tenant DB. No S3-compatible backend, signed URLs, or malware scanning |
| Workflows/reports/dashboards builders | PARTIAL | JSON-defined workflows/reports over fixed datasets; no visual designer, parallel approvals, SLA timers, scheduled reports, or Excel/PDF export |
| Platform dashboard (live aggregates), incidents, service health, audit explorer | COMPLETE | Real queries only; service-health probes use compose DNS names |
| Quotas: plan seat limit (`max_employees`) | PARTIAL | Enforced atomically (advisory lock + conditional INSERT) since 2026-12-14. Storage/API/workflow/document quotas are recorded as usage but not enforced |
| API gateway: domain routing, CORS, Redis rate limit, correlation/traceparent, aggregate OpenAPI | COMPLETE | Gateway unit tests; `/readyz` verifies Redis |
| Deployment hardening | PARTIAL | `docker-compose.prod.yml` publishes only the gateway and drops the org service's Docker-socket/root mount. Single-host topology only; no Kubernetes |
| Location & designation master data | MISSING | Companies/departments/positions exist; designation is an employee field. No standalone location/designation CRUD |
| Employment contract register | MISSING | Contracts exist only as documents with category `contract` |
| Password recovery via email | BLOCKED | No mail provider is configured; authenticated change-password + invites are the recovery paths |
| Privacy lifecycle (consent, access/erasure, retention, legal hold) | MISSING | Tenant isolation and audit exist; no DPDP/GDPR request workflow |
| Observability | PARTIAL | Structured logs, `/metrics`, health endpoints, traceparent propagation. No OpenTelemetry collector, alert rules, or log search |
| SCIM 2.0 / ERP & accounting adapters | MISSING | OIDC SSO and outbound webhooks/integrations exist; no SCIM provisioning or ERP adapters |

## Verification blocked on this machine

Docker/Kiri's WSL VM will not start here, so the following could not be
re-run after the 2026-12-14 changes and must be executed on a working Docker
host before being treated as verified: the PostgreSQL-backed suites
(`cargo test --workspace`), the 14-image Docker build (incl. the new
`HEALTHCHECK`s), the live gateway smoke test, and Playwright E2E. Compile,
clippy (`-D warnings`), formatting (changed files), unit tests, frontend
typecheck/tests, the production frontend build, OpenAPI drift check, and
compose rendering were all verified without Docker.
