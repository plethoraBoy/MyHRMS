# Complete product catalogue

2026-12-15. Every sellable capability, its workspace, and its status.
Detail evidence: `FEATURE_MATRIX.md`. Pricing/entitlements live in the
platform database (`shared.subscription_plans`, `product_modules`),
never hardcoded in the frontend.

## Core platform (always included)

| Capability | Status |
|---|---|
| Identity: Argon2id passwords, JWT + rotating refresh tokens, lockout | COMPLETE |
| MFA (TOTP + recovery codes), OIDC SSO | COMPLETE |
| RBAC: platform + tenant roles, per-user extra permissions, audit | COMPLETE |
| Tenant provisioning on dedicated DB servers, lifecycle, backup/restore | COMPLETE |
| Subscriptions, plans, invoices, payments, lifecycle worker | COMPLETE |
| Module registry + tenant assignments + entitlement enforcement | COMPLETE |
| Gateway: routing, CORS, Redis rate limit, request/trace propagation | COMPLETE |
| In-app notifications (outbox, preferences, templates, dead letters) | COMPLETE |

## Tenant HR modules

| Module | Status | Notes |
|---|---|---|
| Organization & departments | COMPLETE | Companies act as business units; locations/designations masters are roadmap |
| Employees (lifecycle, history, custom fields, CSV import/export) | COMPLETE | |
| Attendance (check-in/out, policy, corrections) | PARTIAL | No shift rosters/timesheets/overtime engine |
| Leave (apply/approve, holidays, pro-rated opening, carry-forward, HR adjustments, delegation) | PARTIAL | No monthly accrual scheduler/expiry/half-day |
| Payroll (runs, payslips, statutory configuration, benefits) | PARTIAL | No country calculation engines or bank/accounting exports |
| Recruitment (requisitions → offers) | COMPLETE | External job boards not integrated |
| Performance & engagement (cycles, goals, reviews, surveys, skills, succession) | COMPLETE | |
| Learning (catalogue, sessions, enrollments, certifications) | COMPLETE | |
| Expenses & travel | COMPLETE | |
| Service desk + POSH (confidential, committee-only) | COMPLETE | |
| Onboarding (templates, cases, task lifecycle) | COMPLETE | |
| Projects (projects, members, tasks, milestones) | COMPLETE | Added 2026-12-15; timesheets/project costing are roadmap |
| Documents (versions, templates, e-signature requests) | PARTIAL | `bytea` storage; no S3 backend |

## Platform add-ons (module registry)

26 registered modules — see `ADDON_CATALOGUE.md` for the generated list and
`MODULE_DEPENDENCY_MATRIX.md` for dependencies. Highlights beyond core HR:
AI HR assistant (env-gated provider), report/dashboard builders, dynamic
forms, workflow builder, workforce planning + contractors, assets,
benefits, engagement/talent, travel, POSH, marketplace/studio.

## Not yet products (roadmap, not pages)

General ledger/AP/AR, procurement & inventory, CRM/sales pipeline,
ITSM beyond the service desk, marketing campaigns, SCIM, email/SMS/push
delivery, privacy-request workflows. Each is specified in
`PRODUCT_ROADMAP.md` with its dependencies; none is stubbed in the UI.
