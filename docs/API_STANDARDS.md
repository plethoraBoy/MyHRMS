# API standards

The endpoint catalogue lives in [API.md](API.md). This document is the rulebook
every service follows.

## Shape

- All public routes go through the gateway at `/api/v1/<domain>/...`.
- `<domain>` is the gateway route prefix (`auth`, `organization`, `employees`,
  `leave`, `notifications`, `attendance`, `payroll`, `recruitment`,
  `performance`, `learning`, `expenses`, `servicedesk`, `onboarding`,
  `platform`).
- Resources are plural nouns (`/applications`, `/tickets`, `/organizations`),
  lower snake/kebab in path segments, no verbs except explicit state actions
  (`/applications/{id}/decision`, `/tickets/{id}/assign`).
- Service-internal calls live under `/internal/...`, require
  `x-internal-token` and are never routed publicly.

## Versioning

The version is a path prefix (`/api/v1`). A breaking change ships as `/api/v2`
with the old version kept until clients migrate. Additive fields and new
endpoints do not bump the version.

## Responses

Success:

```json
{ "data": { }, "meta": { "page": 1, "per_page": 50, "total": 100 } }
```

`meta` is omitted when there is nothing to report. Lists that paginate include
`page`, `per_page` and `total`. Single resources return `{ "data": ... }`.
`204 No Content` is used for deletes/logout and has no body.

Error:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "start_date is required" } }
```

Codes are stable: `AUTH_REQUIRED`, `MFA_REQUIRED`, `FORBIDDEN`, `NOT_FOUND`,
`CONFLICT`, `VALIDATION_ERROR`, `ACCOUNT_LOCKED`, `INTERNAL_ERROR`. Messages are
human-readable and safe to show; never include SQL, stack traces or secrets.

## Pagination, filtering, sorting

- Query: `?page=1&per_page=50` (page 1..100, per_page 1..200).
- Filters are resource-specific query parameters (`status`, `department_id`,
  `from`, `to`, `search`) and are always applied after tenant scoping.
- Lists return newest first unless the resource defines otherwise.

## Authentication and authorization

- `Authorization: Bearer <jwt>` on every non-public route.
- Tenant identity comes from the signed `tid` claim; never from input.
- Permissions are checked in the service (`hrms_security::require`), not only in the UI.
- Platform routes additionally require a `super_admin` of the platform tenant.
- Row scoping (self, direct reports, tenant-wide HR) is enforced in SQL/policy.

## Idempotency

Mutating endpoints that a client may retry accept `Idempotency-Key`. The first
response is stored per tenant/scope and replayed verbatim. Currently required for
leave submission and decisions.

## Request tracing

The gateway assigns or forwards `x-request-id` and returns it on the response.
Services log it with the tenant and user ids. CORS allows `authorization`,
`content-type`, `idempotency-key` and `x-request-id`.

The gateway also propagates a W3C `traceparent`: a valid incoming value is
reused, otherwise a new trace is started. Service access logs include the trace
id. There is no span collector yet.

## OpenAPI

Every service owns a generated contract in `backend/services/<service>/openapi/`
(`<service>.openapi.yaml` + `.json`; organization also ships `platform.openapi.*`).
`scripts/api_inventory.py` derives paths, methods and handler permissions from the
axum route registrations — never hand-edit the artefacts; run `--write` after any
route change. Default (check) mode fails on drift. At runtime each service embeds
its JSON twin (`include_str!`) and serves it at `/api/v1/<domain>/openapi.json`;
the gateway aggregates all of them at `/openapi.json` and lists unreachable
services under `x-unavailable-services`. Request/response bodies are described by
the shared `ApiResponse` / `Error` envelope schemas; per-operation
`x-required-permissions` carries the backend permission codes the handler enforces.
Internal (`/internal/*`) routes are deliberately excluded from the public contracts.
