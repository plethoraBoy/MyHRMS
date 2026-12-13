# API reference (v1)

All routes are served through the gateway at `http://localhost:8080`. Authenticated
routes require `Authorization: Bearer <jwt>`.

> **Authoritative contract:** [API_INVENTORY.md](API_INVENTORY.md) and the per-service
> OpenAPI documents in `backend/services/<service>/openapi/<service>.openapi.yaml`
> are generated from the axum routers by `python scripts/api_inventory.py` and checked
> against them in CI-style runs (`--write` regenerates; default mode fails on drift).
> The gateway serves an aggregate at `/openapi.json`. Each service also serves its own
> document at `/api/v1/<domain>/openapi.json`. This catalogue is a human summary; where
> they disagree, the generated inventory wins.

Canonical alias spellings (same handlers, no duplicated logic; tenant-module
entitlements map them to the same module):

| Alias | Canonical handler behind it |
|---|---|
| `GET/POST /api/v1/organizations`, `GET/PATCH /api/v1/organizations/{id}`, `GET/POST /api/v1/organizations/{id}/departments` | organization companies/departments |
| `GET /api/v1/sessions`, `DELETE /api/v1/sessions/{id}` | auth sessions |
| `GET/POST /api/v1/leave/requests`, `GET /api/v1/leave/requests/{id}`, `POST .../decision`, `POST .../cancel` | leave applications |
| `GET/POST /api/v1/payroll/cycles`, `GET /api/v1/payroll/cycles/{id}`, `POST .../process|approve|finalize|reverse` | payroll runs |
| `GET /platform/api/v1/...` | rewritten by the gateway to `/api/v1/platform/...` (`tenants`→`organizations`, `billing/invoices`→`invoices`, `monitoring/services`→`service-health`) |
| `GET /api/v1/employees/{id}/employment`, `GET .../history`, `GET .../documents`, `PATCH /api/v1/employees/{id}`, `POST .../transfers`, `POST .../separations` | employee service (history is effective-dated `emp.employment_history`; documents are the read-only `org.documents` projection for that employee) |
| `GET /api/v1/attendance/{id}` | one scoped attendance record |

## Envelopes

Success: `{ "data": …, "meta": { … }? }`
Error: `{ "error": { "code": "VALIDATION_ERROR", "message": "…" } }`

Codes: `AUTH_REQUIRED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `VALIDATION_ERROR`,
`ACCOUNT_LOCKED`, `INTERNAL_ERROR`.

Pagination: `?page=1&per_page=50` (page 1..100, per_page 1..200).

## Auth (`/api/v1/auth`)

| Method | Path | Access | Description |
|---|---|---|---|
| POST | `/login` | public | `{tenant_slug, email, password, totp_code?}` → token + roles + permissions; 401 `MFA_REQUIRED` when a code is needed |
| GET | `/me` | bearer | current principal |
| POST | `/logout` | bearer | 204; client discards token |
| GET | `/audit?page&per_page` | `audit.view` | tenant audit log, newest first |
| GET | `/mfa/status` | bearer | `{enabled}` |
| POST | `/mfa/enroll` | bearer | starts enrollment → `{secret, otpauth_url, recovery_codes}` (codes shown once) |
| POST | `/mfa/activate` | bearer | `{code}` verifies TOTP and enables MFA |
| POST | `/mfa/disable` | bearer | `{password}` clears MFA |
| GET | `/access/users` | `auth.access.manage` | tenant users with roles + extra permissions |
| POST | `/access/users` | `auth.access.manage` | create a user `{email, full_name, password, roles[]}` in the caller's tenant |
| GET | `/access/roles` | `auth.access.manage` | platform + tenant roles with their permission codes |
| POST | `/access/roles` | `auth.access.manage` | create a tenant role `{name, permissions[]}` |
| GET | `/access/permissions` | `auth.access.manage` | all grantable permission codes |
| POST | `/access/users/{id}/roles` | `auth.access.manage` | `{role}`; super_admin may only be minted by a super_admin |
| DELETE | `/access/users/{id}/roles/{role}` | `auth.access.manage` | revoke; refusing the caller's own last role returns 409 |
| POST | `/access/users/{id}/permissions` | `auth.access.manage` | `{code}` extra grant on top of roles; wildcard and unknown codes are 422 |
| POST | `/access/users/{id}/grant-all-permissions` | `auth.access.manage` | grant every known permission as an extra grant |
| DELETE | `/access/users/{id}/permissions/{code}` | `auth.access.manage` | revoke an extra permission |

Access changes apply at the user's next login (permissions are carried in the JWT). Every grant
and revoke writes an audit entry.

Lockout: 5 failed attempts (including invalid MFA codes) → 15 minutes. Errors never
reveal whether the email exists. Recovery codes are hashed and single-use.

## Notifications (`/api/v1/notifications`)

| Method | Path | Access | Description |
|---|---|---|---|
| GET | `/?unread&page&per_page` | bearer | caller's notifications only |
| GET | `/unread-count` | bearer | unread total |
| POST | `/{id}/read` | bearer | marks one; 404 outside caller scope |
| POST | `/read-all` | bearer | marks all read |

The notification service consumes `shared.outbox_events` in the background
(at-least-once, idempotent via a unique `(event_id, recipient)` index; poison events are
parked in `notify.dead_letters`).

## Organization (`/api/v1/organization`)

| Method | Path | Access | Description |
|---|---|---|---|
| POST | `/companies` | `organization.manage` | `{name, country_code}` |
| GET | `/companies` | `employee.view` | list |
| POST | `/departments` | `organization.manage` | `{company_id, name, code, parent_id?}` |
| GET | `/departments?company_id` | `employee.view` | list |

## Employees (`/api/v1/employees`)

| Method | Path | Access | Description |
|---|---|---|---|
| POST | `/` | `employee.create` | create record (+ optional `account_email/password/roles`) |
| GET | `/?status&department_id&search&page&per_page` | `employee.view` | list; managers see direct reports |
| GET | `/:id` | `employee.view` | detail; managers only for reports |
| GET | `/analytics` | `employee.view` | server-side workforce aggregates: totals, status mix, department distribution, twelve-month headcount |
| PATCH | `/:id/status` | `employee.status.manage` | `{status, reason?}`; writes history + outbox |
| PATCH | `/:id/transfer` | `employee.update` | `{department_id?, company_id?, manager_id?, effective_from}` |

Statuses: `active`, `probation`, `suspended`, `terminated`.

## Leave (`/api/v1/leave`)

| Method | Path | Access | Description |
|---|---|---|---|
| GET | `/types` | `employee.view` | leave type catalog |
| GET | `/balances?year&employee_id` | `leave.apply` | balances; managers only their own |
| POST | `/applications` | `leave.apply` | requires `Idempotency-Key`; `{leave_type_id,start_date,end_date,reason}` |
| GET | `/applications?status&page&per_page` | `leave.view` | managers see reports + self |
| POST | `/applications/:id/decision` | `leave.approve` | requires `Idempotency-Key`; `{decision: approve\|reject, comment?}` |

Rules: end ≥ start, at most 366 days, working days only (Mon–Fri), no overlap with
pending/approved requests, sufficient balance at submission **and** approval, no
self-approval.

## Internal (service-to-service, `x-internal-token`, never exposed publicly)

| Method | Path | Owner |
|---|---|---|
| POST | `/internal/users` | auth |
| GET | `/internal/companies/:id?tenant_id` | organization |
| GET | `/internal/employees/:id?tenant_id` | employee |
| GET | `/internal/employees/by-user/:user_id?tenant_id` | employee |
| GET | `/internal/employees/:id/manager?tenant_id` | employee |
| GET | `/internal/employees/:id/reports?tenant_id` | employee |

## Attendance (`/api/v1/attendance`)

| Method | Path | Access | Description |
|---|---|---|---|
| POST | `/check-in` | `attendance.view` | one record per employee per day (409 on duplicate) |
| POST | `/check-out` | `attendance.view` | closes today's open record, computes minutes and status |
| GET | `/today` | `attendance.view` | caller's record for today (nullable) |
| GET | `/?from&to&employee_id&page&per_page` | `attendance.view` | scoped list |
| GET | `/summary?month=YYYY-MM&employee_id` | `attendance.view` | month records + totals |
| GET/PUT | `/policy` | view / `attendance.manage` | shift, grace and half-day thresholds |
| POST | `/{id}/corrections` | `attendance.correct` | request a fix to one's own record |
| GET | `/corrections?status` | `attendance.view` | scoped correction list |
| POST | `/corrections/{id}/decision` | `attendance.approve` | approve (applies times) or reject; no self-approval |

## Payroll (`/api/v1/payroll`)

| Method | Path | Access | Description |
|---|---|---|---|
| GET/POST | `/components` | `payroll.manage` | earning/deduction components (fixed or % of basic) |
| GET/POST | `/salaries` | `payroll.manage` | effective-dated basic salary per employee |
| GET/POST | `/runs` | view / `payroll.process` | list runs; create a draft run for a period (one live run per period) |
| GET | `/runs/{id}` | `payroll.view` | run + its payslips |
| POST | `/runs/{id}/process` | `payroll.process` | computes payslips/items/totals; only from draft, once |
| POST | `/runs/{id}/approve` | `payroll.approve` | processed → approved |
| POST | `/runs/{id}/finalize` | `payroll.approve` | approved → finalized |
| POST | `/runs/{id}/reverse` | `payroll.approve` | finalized → reversed (history preserved) |
| GET | `/payslips?employee_id` | `payroll.view` | own payslips; HR sees the tenant |
| GET | `/payslips/{id}` | `payroll.view` | payslip + component lines; own or HR only |
| GET/POST | `/statutory-settings` | `payroll.settings` | effective-dated country configuration values |

Money is PostgreSQL `NUMERIC` end to end (never floats). Statutory rates are configuration,
never hardcoded in code. The run lifecycle is one-way and enforced by the domain layer.

## Recruitment (`/api/v1/recruitment`)

| Method | Path | Access | Description |
|---|---|---|---|
| GET | `/stages` | `recruitment.view` | effective stages (tenant rows override defaults) |
| GET/POST | `/requisitions` | view / `recruitment.manage` | list, create |
| GET | `/requisitions/{id}` | `recruitment.view` | requisition + applications |
| POST | `/requisitions/{id}/status` | `recruitment.manage` | draft/open/on_hold/closed |
| GET/POST | `/candidates` | view / `recruitment.manage` | list, create (email unique per tenant) |
| GET/POST | `/applications` | view / `recruitment.manage` | list (by requisition/stage), create |
| POST | `/applications/{id}/stage` | `recruitment.manage` | forward-only stage move |
| GET/POST | `/applications/{id}/interviews` | view / `recruitment.manage` | list, schedule |
| POST | `/interviews/{id}/feedback` | `recruitment.manage` | feedback, rating 1–5, pass/fail |
| GET/POST | `/applications/{id}/offers` | view / `recruitment.manage` | list, create |
| POST | `/offers/{id}/status` | `recruitment.manage` (approve/reject: `recruitment.approve`) | one-way offer lifecycle; acceptance moves the application to the hired stage |

## Performance (`/api/v1/performance`)

| Method | Path | Access | Description |
|---|---|---|---|
| GET/POST | `/cycles` | view / `performance.manage` | review cycles |
| POST | `/cycles/{id}/status` | `performance.manage` | draft/active/review/calibration/closed |
| GET/POST | `/competencies` | view / `performance.manage` | competency catalogue (seeded defaults) |
| GET/POST | `/goals` | `performance.view` | scoped goals; own by default, HR for anyone |
| PATCH | `/goals/{id}` | owner or HR | progress 0–100, status |
| GET/POST | `/reviews` | view / `performance.manage` | scoped reviews; reviewer resolved from the manager |
| GET | `/reviews/{id}` | self, reports or HR | one review |
| POST | `/reviews/{id}/self` | the review's employee | one-shot self-assessment |
| POST | `/reviews/{id}/manager` | reviewer or HR (`performance.review`) | manager assessment + rating 1.0–5.0 → completed |
| GET/POST | `/reviews/{id}/feedback` | scoped / participant | feedback entries (self, manager, peer) |
| POST | `/reviews/{id}/competencies` | reviewer or HR | rate a competency |

Goal weights per employee/cycle cannot exceed 100%. Reviews are final once completed.

## Learning (`/api/v1/learning`)

| Method | Path | Access | Description |
|---|---|---|---|
| GET | `/me` | `learning.view` | caller's employee id |
| GET/POST | `/programs` | view / `learning.manage` | course groupings |
| GET/POST | `/courses` | view / `learning.manage` | catalogue (mandatory flag, duration) |
| POST | `/courses/{id}/sessions` | `learning.manage` | schedule a session with capacity |
| GET | `/sessions?course_id` | `learning.view` | sessions with live enrolled count |
| POST | `/sessions/{id}/enroll` | `learning.view` | self-enroll; capacity enforced under a row lock |
| GET | `/enrollments?employee_id` | `learning.view` | scoped: self, reports (manager), tenant (HR) |
| POST | `/enrollments/{id}/status` | owner (cancel) / `learning.manage` | enrolled→attended→completed, cancel, no-show; score 0–100 |
| GET/POST | `/certifications` | view / `learning.manage` | scoped list with computed expiry state; HR issues |

## Expenses (`/api/v1/expenses`)

| Method | Path | Access | Description |
|---|---|---|---|
| GET/POST | `/categories` | view / `expense.manage` | categories with optional per-claim cap (NUMERIC) |
| GET/POST | `/claims` | view / `expense.submit` | scoped claims; itemized lines stored as NUMERIC |
| GET | `/claims/{id}` | owner or staff | claim + items |
| POST | `/claims/{id}/status` | owner (submit/cancel) / `expense.approve` | submit → approve/reject → reimburse; authorization checked before the state machine |

## Service desk (`/api/v1/servicedesk`)

| Method | Path | Access | Description |
|---|---|---|---|
| GET | `/me` | `servicedesk.view` | caller's linked employee id (nullable) |
| GET/POST | `/categories` | view / `servicedesk.manage` | active ticket categories |
| GET/POST | `/tickets` | view / `servicedesk.submit` | scoped tickets (own, or whole tenant for staff); `status`/`priority` filters |
| GET | `/tickets/{id}` | requester or staff | ticket + comments; internal notes hidden from requesters |
| POST | `/tickets/{id}/status` | staff / requester cancel+reopen | `{status, note?}`; lifecycle `open→in_progress→resolved→closed`, requester may cancel or reopen |
| POST | `/tickets/{id}/assign` | `servicedesk.manage` | `{assignee_user_id}` (null unassigns) |
| POST | `/tickets/{id}/comments` | requester or staff | `{body, is_internal?}`; internal notes require `servicedesk.manage` |

Requester identity is resolved from the employee service (`/internal/employees/by-user`).
Transitions are validated after authorization so unauthorized callers get 403, never a
state hint.

## Onboarding (`/api/v1/onboarding`)

| Method | Path | Access | Description |
|---|---|---|---|
| GET | `/me` | `onboarding.view` | caller's linked employee id (nullable) |
| GET/POST | `/templates` | view / `onboarding.manage` | checklist templates with task count; `kind` = onboarding or offboarding |
| GET/POST | `/cases` | view / `onboarding.manage` | scoped cases (own, or whole tenant for staff); `kind`/`status` filters |
| GET | `/cases/{id}` | subject or staff | case + ordered tasks with computed due dates |
| POST | `/cases/{id}/status` | `onboarding.manage` | `pending → in_progress → completed`; cancel from either active state |
| POST | `/tasks/{id}/status` | assignee, case subject, or staff | `pending → in_progress → done/skipped`; closing the last required task completes the case |

Template task `offset_days` is applied to the case start date (negative works for
offboarding). Completion is refused with 409 while any required task is open.
Employee identity is resolved from the employee service.

## MyHRMSAdmin product control plane (`/api/v1/platform/studio`)

All routes require the platform `super_admin` role. Metadata lives in the
platform database only; tenant HR data is never read here.

| Method | Path | Description |
|---|---|---|
| GET/POST | `/modules` | List modules with API/feature/tenant counts; create a draft module |
| GET/PATCH | `/modules/{code}` | Module detail (features, APIs, tenants, releases); edit metadata |
| POST | `/modules/{code}/lifecycle` | Set lifecycle; publication requires a validated release |
| POST | `/modules/{code}/generate` | Write Rust/TSX/SQL scaffolding into `MODULE_SCAFFOLD_DIR`, hash artifacts, record a `generated` release |
| POST | `/modules/{code}/validate` | Hash-check artifacts, then run real `rustfmt --check` and `cargo check` in an isolated crate |
| POST | `/modules/{code}/test` | Run `cargo test` on the validated crate |
| POST | `/modules/{code}/publish` | Publish only after tested stage; sets module lifecycle to `published` |
| GET/POST | `/apis` | List/register API definitions (method, path, service, permission, schemas) |
| PATCH | `/apis/{id}` | Edit definition, permission, rate limit or status. Setting `active` requires a recorded successful test call (409 otherwise) |
| POST | `/apis/{id}/generate` | Generate a tenant-scoped Rust handler + migration + OpenAPI fragment into `MODULE_SCAFFOLD_DIR/apis/...`; artifacts are recorded only after the handler passes `cargo check` in an isolated crate. Definitions start as `draft` |
| POST | `/apis/{id}/test` | Execute a request through the gateway with the caller's token; logs status/latency. Redirects are never followed |
| GET | `/apis/openapi` | Combined OpenAPI 3.1 document generated from the registry (deprecated flagged, schemas/permission/module/scope extensions) |
| GET/POST | `/services` | Service registry (14 real services seeded); register a service |
| PATCH | `/services/{identifier}` | Edit service metadata and status |
| GET/POST | `/features` | Feature registry; create feature flags |
| PATCH | `/features/{code}` | Edit feature status/version/dependencies |
| GET | `/releases` | Release history with stages |
| GET | `/entitlements/{tenant_id}/{module_code}` | Effective entitlement = plan inclusion + explicit tenant override |
| GET | `/metrics` | Real counts for platform charts (categories, APIs, services, plans, tenants) |
| GET/POST | `/schema/entities` | List entity definitions / create a draft entity |
| GET/POST | `/schema/entities/{id}/columns` | List/add validated columns (whitelisted types and identifiers) |
| GET | `/schema/entities/{id}/preview` | Preview generated DDL |
| POST | `/schema/entities/{id}/generate` | Record a versioned, generated migration |
| POST | `/schema/entities/{id}/apply` | Apply to `platform` DB or one explicit `tenant_id`; DDL allow-list enforced |
| GET | `/schema/migrations` | Generated/applied migration history |
| GET/POST | `/billing/plans` | List/create subscription plans |
| GET/PUT | `/billing/plans/{code}/modules` | View/set a plan's module entitlements |
| POST | `/billing/sync-entitlements` | Materialise plan modules into tenant assignments; explicit overrides are preserved |
| GET/POST | `/integrations` | Integration registry; secrets are encrypted with `HRMS_SECRET_KEY` |
| PATCH | `/integrations/{id}` | Edit endpoint/config/status or rotate the secret |
| POST | `/integrations/{id}/test` | Send a signed `integration.test` event (`x-hrms-signature`, `x-hrms-timestamp`) |
| GET | `/integrations/{id}/deliveries` | Delivery attempts with status, HTTP code, duration and errors |

Generating scaffolding writes real source files. Generated Rust is compiled
(`cargo check`/`cargo test`) in an isolated throwaway crate whose manifest is
server-generated; artifact hashes are verified before validation, so code
edited on disk after generation is rejected until regenerated. A module cannot
be published until its release is validated and tested.

## Health

`GET /healthz` (liveness: process up, no dependency checks) and
`GET /readyz` (readiness: database reachability on services, Redis ping on the
gateway) on every service and the gateway.
