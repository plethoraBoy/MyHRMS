# Scope of the current implementation

The product prompt describes a multi-month, team-scale platform (19 modules, ~17 service
domains, payroll with country statutory engines, ATS, performance, L&D, documents,
integrations, SIEM-grade audit, Kubernetes). This repository implements thirteen
deployable Rust services (HR domains merged into them) plus the platform control plane,
and records everything not yet delivered as deferred rather than pretending it exists.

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
- Payroll, recruitment, performance, learning, expenses, service desk and onboarding:
  each a full domain service with its tables, permissions, API and workspace UI.
- Platform control plane: organization provisioning on one shared PostgreSQL server
  (separate logical database + dedicated role per tenant), registry, migrations,
  billing/subscriptions, product modules and entitlements, Module/API Studio, support
  tickets and time-limited access grants, platform audit and settings.
- Frontend: login, per-module workspaces, analytics, platform console, theme studio,
  light/dark themes, keyboard-accessible BoardUI components.
- Infra: Dockerfiles per service, docker-compose stack, tenant provisioning providers
  (local Docker, self-hosted, AWS RDS, Azure, GCP), Terraform modules, CI workflow,
  backup/restore docs.

## Deferred

Reporting/analytics exports, notification delivery channels (email/SMS), file
storage, message-broker consumption, Kubernetes.

## Documented assumptions

1. **Leave balances** open on first application of the year at the annual accrual,
   pro-rated by remaining days for employees who joined during that year, plus any
   capped carry-forward from the previous year (`leave_types.carry_forward_max_days`;
   NULL = no carry-forward). HR can adjust balances via
   `POST /api/v1/leave/balances/adjustments` (`leave.balance.adjust`, idempotent).
   There is still no monthly accrual scheduler or expiry job; approval always
   re-checks the balance under a row lock.
2. **Working days** are Monday–Friday excluding tenant holidays
   (`leave.holidays`, managed with `leave.holidays.manage`). Country codes are
   stored on holidays but not yet used to filter by employee location.
3. **Leave years** follow the calendar year of the request start date.
4. **Self-approval** is always rejected; a second approver (or another HR user) must act.
5. **Sessions**: access tokens are stateless JWTs (15 min default) and cannot be
   individually revoked before expiry, but refresh tokens live in a server-side
   store (`auth.refresh_tokens`) with rotation, reuse detection, idle timeout,
   listing and revocation; logout revokes the caller's refresh family.
6. **Manager scope** covers the manager's own record plus direct reports; deeper
   hierarchies need recursive resolution (deferred).
7. **Employee provisioning** is compensated: if the employee insert/history commit
   fails after the login account is created, the account is deleted via the auth
   service's internal endpoint, and the row + history + event now commit in one
   transaction under a per-tenant advisory lock (which also serializes the plan
   seat-cap check).
8. **Pagination** uses `page`/`per_page`; endpoints that return a total include it in
   `meta`, others return the page rows and the UI uses prev/next.
9. **Country payroll/statutory rules**: statutory settings are stored as effective-dated
   configuration values; country-specific calculation engines are not implemented.
10. **Compliance**: technical controls exist (tenant isolation, audit, hashed passwords),
    but no legal compliance claim is made. DPDP/GDPR workflows (consent, erasure,
    retention) are deferred.
