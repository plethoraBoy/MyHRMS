# Backend guidelines

The backend is a Rust 2024 Cargo workspace: `shared/*` crates and `services/*`
binaries. See [PROJECT_STRUCTURE.md](PROJECT_STRUCTURE.md) for the service map.

## Service layout

Every service now uses the same shape: `api/` is a module directory, not a
single file.

```
services/<name>/
├── Cargo.toml
├── src/
│   ├── main.rs        wiring only: config, pool, router, listener
│   ├── lib.rs         module declarations
│   ├── api/
│   │   ├── mod.rs     router + shared helpers (clients, resolvers, scope)
│   │   ├── dto.rs     request/response structs
│   │   ├── health.rs  health/live/ready/metrics/openapi handlers
│   │   └── <domain>.rs one file per resource group (tickets, runs, access…)
│   ├── domain.rs      business rules, state machines (when large enough)
│   ├── policy.rs      pure authorization/scope rules with unit tests
│   └── openapi.rs     OpenAPI spec for this service
└── tests/             PostgreSQL-backed API tests (`#[sqlx::test]`)
```

Examples: `servicedesk/api/{categories,tickets}.rs`,
`attendance/api/{records,corrections,policy}.rs`,
`auth/api/{session,access,audit,internal}.rs`,
`organization/api/{tenant,settings,support,billing}.rs`.
Payroll additionally keeps the layered `domain/`, `application/`,
`infrastructure/` core; its HTTP surface follows the same `api/` shape.

Responsibilities:

- **routes** register paths; **handlers** extract, authorize, call logic, map to DTOs.
- **dto** are request/response structs; never leak SQL rows as ad-hoc JSON when a type exists.
- **services** hold business logic; **repositories** hold SQL.
- **middleware / tenancy / auth** come from the shared crates, not from copies.

## Shared crates first

| Need | Use |
|---|---|
| Error type, response envelope, pagination, `non_empty`, `valid_uuid` | `hrms-common` |
| Pool, migrations, outbox, tenant pools/middleware, provisioning, `map_db_error` | `hrms-database` |
| JWT, `AuthUser`, `require`, role/scope helpers, password hashing, internal auth | `hrms-security` |

Do not re-implement these in a service. If a helper is genuinely cross-cutting,
add it to the shared crate with a unit test.

## Handler rules

1. Take `AuthUser` (or `InternalAuth`) before doing work.
2. Call `hrms_security::require(&user, "domain.action")` for every protected action.
3. Scope every query by `user.tenant_id()`. Never accept a tenant id from the body.
4. Map database errors with `map_db_error`, not by logging and returning a generic 500.
5. Return `ApiResult<Json<ApiResponse<T>>>`; errors use `ApiError` variants.
6. Validate input at the boundary (`PageRequest::validated`, `non_empty`, range checks).
7. Write an audit row for privileged or state-changing actions.

Platform-only handlers additionally prove the caller belongs to the platform tenant
(`org.tenants.slug = PLATFORM_TENANT_SLUG`), not just that they hold `super_admin`.

## Error handling

`ApiError` is the only error type leaving a handler:

| Variant | HTTP | Code |
|---|---|---|
| `Unauthorized` | 401 | `AUTH_REQUIRED` |
| `MfaRequired` | 401 | `MFA_REQUIRED` |
| `Forbidden` | 403 | `FORBIDDEN` |
| `NotFound` | 404 | `NOT_FOUND` |
| `Conflict(_)` | 409 | `CONFLICT` |
| `Validation(_)` | 422 | `VALIDATION_ERROR` |
| `Locked(_)` | 429 | `ACCOUNT_LOCKED` |
| `Internal` | 500 | `INTERNAL_ERROR` |

Never return SQL text, connection strings or internal paths to a caller.

## Transactions and concurrency

- Multi-write operations run in one transaction.
- Use `SELECT … FOR UPDATE` for balances, counters and state machines that can race.
- Emit domain events through the outbox inside the same transaction.
- Idempotency keys for retried submissions.

## Tests

- Pure logic → unit tests in `src` (`policy.rs`, `domain/`).
- Anything touching SQL or routing → `tests/*.rs` with `#[sqlx::test]`.
- Every tenant-facing feature should have at least one isolation assertion
  (tenant A cannot read tenant B).
- `cargo fmt`, `cargo clippy --workspace --all-targets` and `cargo test --workspace`
  must pass.
