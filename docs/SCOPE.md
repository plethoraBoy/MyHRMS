# Scope of the current implementation

The product prompt describes a multi-month, team-scale platform (19 modules, ~17 service
domains, payroll with country statutory engines, ATS, performance, L&D, documents,
integrations, SIEM-grade audit, Kubernetes). It cannot be delivered completely in one
build pass with honest verification. This repository therefore delivers **one fully real
vertical slice**, with full microservice separation, and records everything else as
deferred.

## Delivered (verified)

- Identity: login, JWT, Argon2id, lockout, tenant claim, RBAC permissions.
- Organization: companies, departments (tenant-scoped, parent hierarchy column).
- Employee: create (with optional login provisioning), list with search/status/department
  filters, detail, status transitions, transfers with effective-dated history, manager scope.
- Leave: types, balances, application with working-day calculation, overlap prevention,
  balance validation, idempotent submission and decision, approval history, manager/HR
  authorization, self-approval prevention.
- Gateway: path-based routing by domain prefix, correlation IDs, CORS allowlist,
  Redis rate limiting.
- Onboarding/offboarding: checklist templates with due-date offsets, cases with a
  pending → in_progress → completed/cancelled lifecycle, task ownership, required-task
  gate before completion, employee self-service for their own checklist.
- Role-based access: navigation and routes are filtered by permission (employee, manager,
  HR roles see their default pages), and a super-admin/tenant-admin Access workspace
  manages roles plus per-user extra permissions with an audit trail.
- Frontend: login, overview dashboard with real aggregates, employee directory with
  create form and CSV export, leave workspace (balances, apply, requests, approvals),
  light/dark themes, keyboard-accessible BoardUI components.
- Infra: Dockerfiles per service, docker-compose stack, CI workflow, backup/restore docs.

## Deferred (tracked in IMPLEMENTATION_CHECKLIST.md)

Documents, HR service desk reporting/analytics, notification delivery channels,
reporting exports, admin settings, SSO, file storage, message broker consumption,
Kubernetes.

## Documented assumptions

1. **Leave balances** open at the full annual accrual on the first application. There is
   no accrual scheduler or HR balance adjustment yet; approval always re-checks the
   balance under a row lock.
2. **Working days** are Monday–Friday. Holiday calendars are not part of this slice.
3. **Leave years** follow the calendar year of the request start date.
4. **Self-approval** is always rejected; a second approver (or another HR user) must act.
5. **Sessions** are stateless JWTs (15 min default). Logout is client-side; early
   revocation needs a server-side session/refresh-token store (deferred).
6. **Manager scope** covers the manager's own record plus direct reports; deeper
   hierarchies need recursive resolution (deferred).
7. **Employee provisioning** is not compensated if the employee insert fails after the
   login account is created (marked with a `shortcut:` comment).
8. **Pagination totals** are not exposed by list endpoints yet; the UI uses prev/next.
9. **Country payroll/statutory rules** are not implemented in this pass.
10. **Compliance**: technical controls exist (tenant isolation, audit, hashed passwords),
    but no legal compliance claim is made. DPDP/GDPR workflows (consent, erasure,
    retention) are deferred.
