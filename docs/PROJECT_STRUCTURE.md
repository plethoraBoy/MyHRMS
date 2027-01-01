# Project Structure

Canonical layout for the MyHRMS monorepo. Service internals keep their existing
`api/` + `domain/`/policy layout; do not force folder-per-layer renames.

## Top level

```
apps/web                 Next.js 16 App Router frontend (PWA + Tauri shell host)
apps/native              Tauri 2 native shell (Windows/Linux/macOS/Android/iOS)
packages/ui              Daylight design system (React Aria + Tailwind tokens)
packages/shared          Domain types, permission codes, formatters
packages/api-client      Typed gateway client + TanStack Query hooks
backend/services         13 deployable Rust (Axum) service binaries
backend/shared           Common errors/envelopes, database/tenancy, security
backend/migrations       Versioned SQLx migrations (platform + tenant schemas)
docs/                    Architecture, security, deployment, audit, guides
scripts/                 Dev/CI helpers (api inventory, link check, backups)
deploy/                  Kubernetes manifests
.github/workflows        CI, security, release, platform build workflows
docker-compose.yml       Local dev stack (Postgres, Redis, gateway, services)
docker-compose.prod.yml  Hardened production compose
```

## Backend deployables (13)

| Binary | Default port | Responsibility |
|---|---:|---|
| `hrms-gateway` | 8080 | Routing, CORS, rate limiting, OpenAPI aggregate (`/openapi.json`) |
| `hrms-auth` | 8081 | Identity, JWT, MFA, sessions, audit query, internal user provisioning |
| `hrms-organization` | 8082 | Companies/departments, platform control plane (tenants, billing, modules, support) |
| `hrms-people-workforce` | 8083 | Employee, leave, attendance, onboarding (merged HR domains) |
| `hrms-communications` | 8085 | Notifications + Connect (outbox consumer, in-app center) |
| `hrms-finance-payroll` | 8087 | Payroll + expenses |
| `hrms-talent-hiring` | 8088 | Recruitment, performance, learning |
| `hrms-work-management` | 8094 | Projects, service desk, assets, documents |
| `hrms-school-core` | 8095 | School core domain |
| `hrms-school-student` | 8096 | School student domain |
| `hrms-school-health` | 8097 | School health domain |
| `hrms-school-pharmacy` | 8098 | School pharmacy domain |
| `hrms-school-reporting` | 8099 | School reporting domain |

HR domains (employee, leave, attendance, payroll, recruitment, performance,
learning, expenses, service desk, onboarding, notifications, projects, connect)
are modules inside the merged deployables above — there are no separate binaries
for each domain.

## Frontend

- `apps/web/src/app` — App Router routes (tenant app + `/platform/*` control plane).
- `apps/web/src/components` — feature components.
- `apps/web/src/lib` — API/query/auth/navigation utilities.
- `packages/ui/src` — shared Daylight components; apps import from `@myhrms/ui`.

## Contracts

- Per-service OpenAPI: `backend/services/*/openapi/`.
- Aggregate: gateway `/openapi.json`.
- Drift check/regeneration: `python scripts/api_inventory.py` (`--write` to regenerate).
