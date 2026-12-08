# Enterprise HRMS

Multi-tenant Human Resource Management System: Next.js 16 frontend, Rust (Axum) domain
services behind an API gateway, PostgreSQL, Redis.

This repository currently implements a **fully working vertical slice** of the platform
(auth, organization, employee lifecycle, leave with approvals). The remaining modules
from the product specification are tracked in `IMPLEMENTATION_CHECKLIST.md` and are
explicitly out of scope for this pass, not silently omitted. See `docs/SCOPE.md`.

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
| Frontend dashboard, employee directory, leave workspace, security settings, dark mode | ✅ |

## Requirements

- Node.js 22+ and Yarn 4 (Corepack)
- Rust stable (edition 2024)
- Docker Desktop (PostgreSQL 17 + Redis 7)

## Local development

```bash
cp .env.example .env          # fill in real local secrets
docker compose up -d postgres redis

# Backend (each in its own terminal, or all via compose)
cd backend
cargo run -p hrms-auth          # :8081
cargo run -p hrms-organization  # :8082
cargo run -p hrms-employee      # :8083
cargo run -p hrms-leave         # :8084
cargo run -p hrms-gateway       # :8080

# One-time seed: creates the tenant and first administrator
# BOOTSTRAP_TENANT_SLUG/BOOTSTRAP_ADMIN_EMAIL/BOOTSTRAP_ADMIN_PASSWORD must be set
cargo run -p hrms-auth -- bootstrap

# Frontend
yarn install
yarn dev                       # http://localhost:3000
```

Migrations run automatically at service startup (`sqlx::migrate!`), so a fresh database
is provisioned on first boot. Do not create tables by hand.

## Tests

```bash
cd backend && cargo test --workspace   # unit tests: JWT/authz, password hashing, lockout, leave math, scope policy
yarn workspace web typecheck
yarn workspace web build
```

## Repository layout

```
apps/web                 Next.js 16 app (App Router)
packages/ui              BoardUI design system (source-owned components)
backend/shared           common errors/DTOs, database pool + outbox, security (JWT, RBAC)
backend/services         auth, organization, employee, leave, gateway (independent binaries)
backend/migrations       versioned SQL schema
docs/                    architecture, API, scope, authorization, deployment, testing
docker-compose.yml       Postgres, Redis, all five services, gateway
```

## Security notes

- Argon2id password hashing; generic login errors (no account enumeration).
- Every tenant-owned row carries `tenant_id`; services filter on the tenant claim in the
  signed JWT, never on a client-supplied tenant id.
- Authorization is enforced in the Rust services (`hrms_security::require`), not in the UI.
- Tokens are HS256; set a strong `JWT_SECRET` and rotate it per environment.
- Never commit `.env`; `.env.example` holds placeholders only.
