# Module development guide

How a new HR module is added end to end without breaking the existing ones.

## 1. Data model

1. Add a migration in `backend/migrations/` (`0028_<module>.sql`) creating
   `CREATE SCHEMA IF NOT EXISTS <domain>` and its tables.
2. Every tenant table: `tenant_id uuid NOT NULL`, PK, FKs, tenant-leading index,
   timestamps, `NUMERIC` money. See [DATABASE_STANDARDS.md](DATABASE_STANDARDS.md).
3. Seed permission codes and role grants in the same migration (follow the
   existing `auth.permissions` seeds).

## 2. Backend service

1. Create `backend/services/<module>/` with `Cargo.toml` (workspace deps) and
   `src/{main,lib,api,openapi}.rs` (+ `domain.rs`/`policy.rs` when needed).
2. Copy the wiring of an existing service (`main.rs`): pool, `JwtConfig`,
   `TenantPools`, `bind_addr`.
3. Handlers: `AuthUser` first, `require(&user, "<module>.view")`, tenant-scoped
   SQL, `map_db_error`, `ApiResponse` envelope.
4. Internal endpoints (if another service needs data) go under `/internal/`
   with `InternalAuth`.
5. Integration tests in `tests/` with `#[sqlx::test]`, including a cross-tenant
   isolation case.

## 3. Gateway and registry

1. Add the route prefix and service URL in `backend/services/gateway/src/main.rs`.
2. Add the service to the `SERVICES` health list in the organization service.
3. Register the API definitions in the platform registry (migration or API
   Studio) so the control plane documents them.

## 4. Frontend

1. `packages/shared/src/types.ts`: row and detail types matching the API.
2. `packages/api-client/src/client.ts` + `hooks.ts`: typed calls and query hooks.
3. `apps/web/src/modules/<module>/components/`: views composed from BoardUI
   patterns (`PageHeader`, `SectionCard`, `DataTable`, forms).
4. `apps/web/src/app/(app)/<module>/page.tsx`: thin route rendering the view.
5. Add the nav item and permission to `apps/web/src/lib/navigation/items.ts`.
6. Add permission codes to `packages/shared/src/permissions.ts`.

## 5. Verification

```bash
cd backend
cargo fmt --all -- --check
cargo clippy --workspace --all-targets
cargo test --workspace            # with DATABASE_URL

yarn workspace web test
yarn workspace web typecheck
yarn workspace web build
```

A module is done when the API is tenant-isolated, the UI has loading/error/empty
states, permissions are enforced server-side, and all gates above pass.
