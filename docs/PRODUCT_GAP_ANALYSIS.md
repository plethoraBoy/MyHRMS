# Product gap analysis

2026-12-15. Companion to `FEATURE_MATRIX.md` (capability-level COMPLETE /
PARTIAL / MISSING / BLOCKED with evidence). This file records the *product*
gaps behind those classifications and their commercial priority.

## Audience coverage

| Audience | Covered today | Principal gaps |
|---|---|---|
| Small business (single entity, <50 staff) | Core HR, leave, attendance, payroll runs, expenses | No guided setup wizard; payroll is configuration-driven only (no statutory engine) |
| Medium business (multi-department) | Departments, manager scope, approvals, onboarding, recruitment pipeline | No shift rosters/timesheets; approval chains are single-step manager/HR |
| Large enterprise / multi-entity groups | Tenants are companies; companies under a tenant act as business units | No legal-entity master, consolidated cross-company reporting, or country packs beyond configuration |
| Remote/hybrid & hourly workforces | Check-in/out with policy, corrections | No mobile attendance, geo/box policies, overtime automation, or scheduling |
| Finance | Payroll runs, payslips, expense reimbursement states | No bank/accounting exports, reconciliation, or maker-checker payroll approval segregation |
| Platform operator | Full control plane (tenants, billing, modules, support, audit) | Usage quotas recorded but mostly unenforced; no alerting |

## Priority gaps (highest product value first)

1. **Guided tenant setup** — provisioning creates the database and first admin,
   but org structure, holidays, leave types, payroll components and imports are
   manual per-module steps. A setup wizard (Part 14 of the expansion brief)
   is the largest onboarding-value item. Dependencies: locations/designations
   masters (missing), import framework (partial: employee CSV only).
2. **Time management depth** — shifts, rotas, timesheets, overtime rules.
   Attendance today is check-in/out against one policy per tenant.
3. **Payroll depth** — statutory engines per country (India pack first:
   PF/ESI/PT/TDS as configuration + calculators), salary revision history,
   bank/accounting exports, reconciliation. Statutory settings exist as
   effective-dated configuration; no calculation engine is claimed compliant.
4. **Leave depth** — monthly accrual scheduler with expiry and encashment;
   half-day leave. (Opening-balance pro-rating, holidays, carry-forward and
   HR adjustments shipped 2026-12-14.)
5. **Notification delivery** — email/SMS/push providers are absent; in-app
   only. This also blocks password-recovery email. Provider credentials are
   the external dependency; the preference/queue/dead-letter plumbing exists.
6. **Document storage** — binaries in tenant DB (`bytea`). S3-compatible
   backend with signed URLs is the scaled design; interface exists at the
   document service boundary only.
7. **Privacy lifecycle** — consent, access/erasure requests, retention
   schedules, legal holds (DPDP/GDPR workflows). Audit logging exists;
   the request workflow does not.
8. **Quota enforcement depth** — seat cap is atomic; storage/API/workflow/
   document quotas are metered as usage but not enforced.
9. **Integrations** — outbound webhooks + OIDC SSO exist. SCIM, accounting
   and ERP connectors do not; each needs a credentialed provider to verify.
10. **Approval depth** — workflows are JSON-defined sequential steppers
    (organization builders) plus module-native approvals (leave, attendance
    corrections, expenses, payroll runs). No parallel approvals, SLA timers,
    or a single cross-module inbox backend (the approvals inbox page added
    2026-12-15 aggregates the three highest-volume queues read-only).

## Deliberately not gaps

- No Kubernetes: single-host Docker topology is the supported deployment.
- No second frontend framework or design system: BoardUI is canonical.
- No per-feature microservices: organization service hosts platform +
  expansion domains by design (see `ARCHITECTURE.md`).
