# API reference (v1)

All routes are served through the gateway at `http://localhost:8080`. Authenticated
routes require `Authorization: Bearer <jwt>`.

## Envelopes

Success: `{ "data": …, "meta": { … }? }`
Error: `{ "error": { "code": "VALIDATION_ERROR", "message": "…" } }`

Codes: `AUTH_REQUIRED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `VALIDATION_ERROR`,
`ACCOUNT_LOCKED`, `INTERNAL_ERROR`.

Pagination: `?page=1&per_page=50` (page 1..100, per_page 1..200).

## Auth (`/api/v1/auth`)

| Method | Path | Access | Description |
|---|---|---|---|
| POST | `/login` | public | `{tenant_slug, email, password}` → token + roles + permissions |
| GET | `/me` | bearer | current principal |
| POST | `/logout` | bearer | 204; client discards token |
| GET | `/audit?page&per_page` | `audit.view` | tenant audit log, newest first |

Lockout: 5 failed attempts → 15 minutes. Errors never reveal whether the email exists.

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

## Health

`GET /healthz` (liveness) and `GET /readyz` (database reachability) on every service
and the gateway.
