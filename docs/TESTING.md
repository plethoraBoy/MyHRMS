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

## Dependency audit status (known, verified 2027-01-01)

- `yarn npm audit --all --recursive`: no security vulnerabilities reported; one
  moderate *deprecation* advisory is reported for `eslint@9.39.5`
  (`web@workspace:apps/web`) with exit code 1. Track ESLint upgrade separately;
  this is not a CVE/security advisory in the audit output.
- `cargo audit` (advisory DB 1722 entries, 417 crates scanned): 2 known
  warnings, no fixed upgrade available at time of writing:
  - `RUSTSEC-2026-0543` (`chrono 0.4.46`, unmaintained) — transitive; no fixed
    upgrade available. Mitigation: track upstream / replacement path; do not
    ignore new advisories.
  - `ecdsa 0.17.0` (yanked, pulled via `jsonwebtoken -> p256`) — transitive; no
    fixed upgrade in-tree at time of writing. Mitigation: track upstream
    dependency updates.

These are documented as known/accepted risk with mitigation by tracking
upstream; do not suppress audit output or hide new findings.

## Local test database cleanup

`#[sqlx::test]` creates throwaway PostgreSQL databases (names like
`_sqlx_test_*`). Local integration runs may also leave `testorg_*` databases.
These are disposable local test artifacts.

Safe cleanup rules:
- Only drop databases matching `_sqlx_test*` or `testorg_*`.
- Confirm no active test run is using them.
- Never drop `admin_hrms` or any non-test database.

Example (review the list before dropping):

```bash
# List candidate test DBs
psql "$DATABASE_URL" -Atc "SELECT datname FROM pg_database WHERE datname LIKE '_sqlx_test%' OR datname LIKE 'testorg_%' ORDER BY 1;"

# Drop one candidate after review (run per DB name you intend to remove)
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c 'DROP DATABASE IF EXISTS "_sqlx_test_example";'
```

On PowerShell, quote the SQL/DB names carefully; prefer dropping one reviewed
database at a time.

## CI

GitHub Actions (`.github/workflows/ci.yml`) runs the link check, frontend
typecheck/test/build, Rust fmt/clippy/tests, and API inventory drift check on
push/PR. Do not report CI green without the actual Actions run URL/result.
