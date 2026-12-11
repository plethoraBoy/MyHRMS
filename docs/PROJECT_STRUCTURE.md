# Project structure

MyHRMS is one monorepo with three layers: the Next.js web app, the BoardUI /
shared TypeScript packages, and the Rust backend workspace. The structure below
is the current on-disk layout, not a target.

```
dorcos_hrms/
├── apps/
│   └── web/                        Next.js 16 App Router frontend (MyHRMSAdmin)
│       ├── public/
│       └── src/
│           ├── app/                routes only
│           │   ├── (app)/          authenticated shell: one folder per page
│           │   │   ├── layout.tsx  session + permission guard, AppShell
│           │   │   ├── page.tsx    overview / platform overview
│           │   │   ├── employees/ attendance/ leave/ payroll/ ...
│           │   │   └── platform/   SaaS control plane pages
│           │   ├── login/          tenant sign-in
│           │   ├── platform/login/ operator sign-in
│           │   ├── layout.tsx      document shell
│           │   └── providers.tsx   TanStack Query + API client bootstrap
│           ├── components/         app-level pieces that need routing/session
│           ├── lib/                cross-module frontend libraries
│           │   ├── navigation/     nav items, route guards, breadcrumb titles
│           │   └── ...
│           ├── modules/            one folder per business domain
│           │   └── <domain>/
│           │       ├── components/
│           │       └── lib/        (analytics only)
│           └── stores/             Zustand stores (session)
│
├── packages/
│   ├── ui/                         BoardUI design system + HRMS patterns
│   │   └── src/components/
│   │       ├── base/               BoardUI primitives
│   │       ├── application/        BoardUI application blocks (charts, data table…)
│   │       ├── foundations/        direction, icons, scroll-fade, template copy
│   │       └── patterns/           HRMS-wide compositions (PageHeader, DataTable…)
│   ├── shared/                     domain types, permission codes, formatting
│   └── api-client/                 typed gateway client + TanStack Query hooks
│
├── backend/                        Rust workspace (edition 2024)
│   ├── Cargo.toml                  workspace members = shared/* + services/*
│   ├── shared/
│   │   ├── common/                 ApiError/ApiResponse, pagination, validation
│   │   ├── database/               pool, migrations, outbox, tenant routing,
│   │   │                           provisioning, encryption, map_db_error
│   │   └── security/               JWT, AuthUser, RBAC helpers, Argon2id
│   ├── services/                   14 deployable services (see table)
│   ├── migrations/                 one ordered SQL history, 0001…0027
│   └── generated/                  Module Studio output (git-ignored artifacts)
│
├── infra/terraform/                AWS / Azure / GCP tenant database modules
├── scripts/                        dev, tenant cloud provisioning
├── docs/                           this documentation
└── docker-compose.yml              Postgres, Redis, gateway and all services
```

## Backend services and ports

| Service | Crate | Port | Owns |
|---|---|---|---|
| gateway | `hrms-gateway` | 8080 | no data; routing, CORS, rate limit, request id |
| auth | `hrms-auth` | 8081 | `auth.*`, tenant audit |
| organization | `hrms-organization` | 8082 | `org.*` + platform control plane |
| employee | `hrms-employee` | 8083 | `emp.*` |
| leave | `hrms-leave` | 8084 | `leave.*` |
| notification | `hrms-notification` | 8085 | `notify.*`, outbox consumer |
| attendance | `hrms-attendance` | 8086 | `att.*` |
| payroll | `hrms-payroll` | 8087 | `payroll.*` |
| recruitment | `hrms-recruitment` | 8088 | `recruit.*` |
| performance | `hrms-performance` | 8089 | `perf.*` |
| learning | `hrms-learning` | 8090 | `learn.*` |
| expense | `hrms-expense` | 8091 | `expense.*` |
| servicedesk | `hrms-servicedesk` | 8092 | `servicedesk.*` |
| onboarding | `hrms-onboarding` | 8093 | `onboarding.*` |

Each service is an independent binary with its own `src/main.rs`, `src/lib.rs`,
`src/api.rs`, `src/openapi.rs` and a `tests/` integration suite. Shared crates
hold only cross-cutting concerns; no service reaches into another service's
tables.

## Frontend module map

`apps/web/src/modules/` owns the business UI for each page: `access`,
`analytics`, `attendance`, `auth`, `dashboard`, `employees`, `expenses`,
`learning`, `leave`, `notifications`, `onboarding`, `organization`, `payroll`,
`performance`, `platform`, `recruitment`, `servicedesk`, `settings`, `theme`.

Routes stay thin:

```tsx
import { EmployeesView } from "@/modules/employees/components/employees-view";

export default function EmployeesPage() {
  return <EmployeesView />;
}
```

Feature code (tables, forms, dialogs, aggregates) lives in the module, not in
`app/`. See [MODULE_DEVELOPMENT_GUIDE.md](MODULE_DEVELOPMENT_GUIDE.md).
