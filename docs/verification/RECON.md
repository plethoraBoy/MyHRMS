# Recon (Step 0)

## Stack
- Docker compose: 16 services total in compose (13 Rust deployables incl gateway + postgres + redis + clamav) plus `backup` profile service.
- Rust deployables: auth, organization, people-workforce, talent-hiring, finance-payroll, work-management, communications, school-core, school-student, school-health, school-pharmacy, school-reporting, gateway.
- DB: Postgres 17-alpine (127.0.0.1:5433->5432 in local compose), Redis 7-alpine (6379).
- Gateway: :8080, routes `/api/v1/*` to backend services. Health: `/healthz`, `/health/live`, `/health/ready` (readyz checks upstreams/redis).

## Health/readiness signals
- All Rust services expose `/healthz`, `/health/live`, `/health/ready` (Axum). Gateway readyz aggregates upstream readiness.
- Postgres: `pg_isready` healthcheck present.
- Redis: `redis-cli ping` healthcheck present.
- ClamAV: `pidof clamd` healthcheck present (weak readiness signal).

## Auth/bootstrap
- Login: `POST /api/v1/auth/login` (tenant_slug/email/password). Returns access/refresh tokens.
- Admin bootstrap: CLI `cargo run -p hrms-auth -- bootstrap` (or binary arg `bootstrap`). Requires `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD` (>=12 chars); optional `BOOTSTRAP_TENANT_NAME/SLUG` (defaults Default/default). Applies migrations then creates tenant/admin.
- Platform org provisioning: `POST /api/v1/platform/organizations` (platform admin token) provisions real tenant DB.

## DB/migrations
- Migrations in `backend/migrations` (0001-0093, gaps 0084/0089). Applied automatically at service startup via `sqlx::migrate!` and by bootstrap.
- Shared control-plane schema (`shared.*`) + tenant schemas. Tenant DBs named by slug pattern.

## Playwright E2E
- Config: `apps/web/playwright.config.ts` (baseURL http://localhost:3000, API 8080).
- Specs: `e2e/workflow.spec.ts`, `e2e/a11y-smoke.spec.ts`.
- workflow.spec.ts requires `E2E_ADMIN_EMAIL`, `E2E_ADMIN_PASSWORD`, `E2E_TENANT_SLUG` (default "default") and full stack.

## Ports (compose)
- gateway 8080, auth 8081, org 8082, people 8083, comms 8085, finance 8087, talent 8088, work 8094, school-core 8095, student 8096, health 8097, pharmacy 8098, reporting 8099.

## Gaps/risks observed
- Only gateway should publish host port per task; compose currently publishes many.
- Rust service healthchecks not in compose (only infra). Dockerfiles/images may lack curl/wget.
- ClamAV image not pinned to immutable tag beyond 1.4; no persistent db volume.
- Postgres max_connections default (100) may be tight for 13 services; pool sizing needs control.
- E2E needs disposable tenant bootstrap and .env.e2e wiring.
