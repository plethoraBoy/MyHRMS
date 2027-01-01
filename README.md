# Enterprise HRMS

Multi-tenant Human Resource Management System: Next.js 16 frontend, Rust (Axum) domain
services behind an API gateway, PostgreSQL, Redis.

This repository implements the HRMS platform as thirteen deployable Rust services
behind the API gateway plus a Next.js 16 frontend. The HR domains (employee, leave,
attendance, payroll, recruitment, performance, learning, expenses, service desk,
onboarding, notifications, projects, connect) are internal modules of the merged
deployables (see `docs/PROJECT_STRUCTURE.md`). Platform control-plane features
(multi-tenant provisioning, billing, modules, support) live alongside them in
MyHRMSAdmin.

## What works today

| Area | Status |
|---|---|
| Login with Argon2id password hashing, JWT sessions, lockout after 5 failed attempts | ✅ |
| TOTP MFA with single-use recovery codes (enroll, activate, disable, enforced at login) | ✅ |
| Tenant isolation from the signed token on every query | ✅ |
| Company / department management | ✅ |
| Employee create / list / filter / search / detail / status change / transfer with effective-dated history | ✅ |
| Login-account provisioning during employee creation (service-to-service) | ✅ |
| Leave types, balances, application (overlap + balance validation, idempotent), manager/HR approval, decision history | ✅ |
| Manager-scoped access to direct reports | ✅ |
| Notification service consuming the outbox asynchronously (idempotent, dead-lettered) + in-app notification center | ✅ |
| Audit log for login and admin actions | ✅ |
| Transactional outbox for domain events | ✅ (consumed by the notification service) |
| Tenant routing to one shared PostgreSQL server: separate logical database + dedicated least-privilege role per organisation (`shared_postgres`, the default), encrypted tenant credentials, provider abstraction for future dedicated servers | ✅ |
| Attendance, payroll (NUMERIC money, one-way run lifecycle), recruitment, performance, learning, expenses, service desk, onboarding | ✅ |
| Platform console: organizations, provisioning, migrations, billing, modules, support, audit, settings | ✅ |
| Frontend workspace for every module, Daylight design system, dark mode | ✅ |

## Requirements

- Node.js 22+ and Yarn 4 (Corepack)
- Rust stable (edition 2024)
- Kiri or Docker (PostgreSQL 17 + Redis 7)

## Local development

```bash
cp .env.example .env          # fill in real local secrets
docker compose up -d postgres redis

# Backend: the 13 deployables (or just `docker compose up` for all).
# HR domains run inside the merged binaries - there is no separate
# hrms-employee/hrms-leave binary any more.
cd backend
cargo run -p hrms-gateway          # :8080
cargo run -p hrms-auth             # :8081
cargo run -p hrms-organization     # :8082
cargo run -p hrms-people-workforce # :8083  (employee, leave, attendance, onboarding)
cargo run -p hrms-communications   # :8085  (notifications, connect)
cargo run -p hrms-finance-payroll  # :8087  (payroll, expenses)
cargo run -p hrms-talent-hiring    # :8088  (recruitment, performance, learning)
cargo run -p hrms-work-management  # :8094  (projects, service desk, assets, documents)
# school-core/student/health/pharmacy/reporting on :8095-:8099
# `scripts/dev-backend.ps1` and docker compose start the whole set.

# One-time seed: creates the tenant and first administrator
# Set BOOTSTRAP_* values in .env (see .env.example); BOOTSTRAP_ADMIN_EMAIL and
# BOOTSTRAP_ADMIN_PASSWORD are required (password >= 12 chars).
cargo run -p hrms-auth -- bootstrap

# Frontend
yarn install
yarn dev                       # http://localhost:3000
```

Migrations run automatically at service startup (`sqlx::migrate!`), so a fresh database
is provisioned on first boot. Do not create tables by hand.

## Tests

```bash
cd backend && cargo test --workspace   # unit + PostgreSQL-backed API/integration tests
yarn workspace web test               # aggregation/chart math
yarn workspace web typecheck
yarn workspace web build
```

Integration tests use `#[sqlx::test]`, which creates throwaway databases from
`DATABASE_URL` (required — without it the suites panic rather than skip), so the
database user needs `CREATEDB`. Point it at the local compose Postgres, e.g.
`postgres://hrms:<password>@localhost:5432/<db>` (or your `POSTGRES_PORT`). See `docs/TESTING.md`.

API contracts are generated from the routers: `python scripts/api_inventory.py`
checks drift, `--write` regenerates `backend/services/*/openapi/` and
`docs/API_INVENTORY.md`. The gateway serves an aggregate at `/openapi.json`.

## Repository layout

```
apps/web                 Next.js 16 app (App Router)
packages/ui              Daylight design system (source-owned components)
packages/shared          domain types, permission codes, formatters
packages/api-client      typed gateway client + TanStack Query hooks
backend/shared           common errors/envelopes, database + tenancy, security
backend/services         13 deployable service binaries (see docs/PROJECT_STRUCTURE.md)
backend/migrations       versioned SQL schema (platform + tenant)
docs/                    architecture, structure, API, standards, deployment, testing
docker-compose.yml       Postgres, Redis, gateway and all services
```

## Cross-platform clients

The same Next.js frontend ships as the web/PWA deployment and inside a Tauri 2
shell (`apps/native`) for Windows, Linux, macOS, Android and iOS. All clients use
the same API gateway, authentication, tenancy and business logic. See:

- [docs/CROSS_PLATFORM_ARCHITECTURE.md](docs/CROSS_PLATFORM_ARCHITECTURE.md)
- [docs/CROSS_PLATFORM_IMPLEMENTATION.md](docs/CROSS_PLATFORM_IMPLEMENTATION.md)
- [docs/CROSS_PLATFORM_TESTING.md](docs/CROSS_PLATFORM_TESTING.md) (verified results)
- [docs/PLATFORM_BUILD_GUIDE.md](docs/PLATFORM_BUILD_GUIDE.md)
- [docs/APP_SECURITY.md](docs/APP_SECURITY.md)

## Security notes

- Argon2id password hashing; generic login errors (no account enumeration).
- Every tenant-owned row carries `tenant_id`; services filter on the tenant claim in the
  signed JWT, never on a client-supplied tenant id.
- Authorization is enforced in the Rust services (`hrms_security::require`), not in the UI.
- Tokens are HS256; set a strong `JWT_SECRET` and rotate it per environment.
- Never commit `.env`; `.env.example` holds placeholders only.
