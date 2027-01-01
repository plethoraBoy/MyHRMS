# Testing

Authoritative test/validation guide. See also `AGENTS.md` §7 and
`docs/CROSS_PLATFORM_TESTING.md` for native/E2E platform verification.

## Prerequisites

- Node.js 22+ and Yarn 4 (Corepack): `corepack enable`
- Rust stable (edition 2024)
- PostgreSQL 17 + Redis 7 for integration/E2E (`docker compose up -d postgres redis`)
- `DATABASE_URL` pointing at a Postgres user with `CREATEDB` for Rust DB-backed tests
  (sqlx `#[sqlx::test]` creates throwaway databases)

## Required checks (per AGENTS.md)

```bash
yarn install --immutable
yarn workspace web typecheck
yarn workspace web test
yarn workspace web build
cd backend && cargo fmt --all --check
cd backend && cargo clippy --workspace --all-targets -- -D warnings
cd backend && python ../scripts/api_inventory.py
node scripts/check-links.mjs
```

## Backend

```bash
cd backend
cargo test --workspace                 # unit + DB-backed integration tests (needs DATABASE_URL)
cargo test -p <crate>                  # single crate
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
```

Notes:
- DB-backed tests panic (not skip) when `DATABASE_URL` is missing.
- Migrations run automatically at service startup (`sqlx::migrate!`).

## Frontend

```bash
yarn workspace web typecheck
yarn workspace web test                # node:test (aggregation/navigation/math suites)
yarn workspace web build
```

Frontend unit tests currently cover pure logic (aggregation, calendar,
navigation). No component/rendering tests; Playwright covers critical flows.

## Contracts and links

```bash
python scripts/api_inventory.py        # drift check (CI gate)
python scripts/api_inventory.py --write  # regenerate after router changes
node scripts/check-links.mjs           # internal links/routes/assets
node scripts/check-links.mjs --external  # includes external URL audit
```

## End-to-end / smoke

- Playwright E2E: requires backend running (see `docs/CROSS_PLATFORM_TESTING.md`).
- Cross-tenant smoke: `scripts/cross-tenant-smoke.ps1`.
- Full local stack: `docker compose up` (see `README.md`).

## CI

GitHub Actions (`.github/workflows/ci.yml`) runs the link check, frontend
typecheck/test/build, Rust fmt/clippy/tests, and API inventory drift check on
push/PR. Do not report CI green without the actual Actions run URL/result.
