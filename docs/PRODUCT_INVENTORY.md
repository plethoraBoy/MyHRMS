# MyHRMSAdmin — product inventory and implementation matrix

Source of truth: frontend routes under `apps/web/src/app`, Axum routers in
`backend/services/*/src/api.rs`, tables in `backend/migrations`, and the live
service registry seeded in `shared.service_registry`.

## Platform vs tenant responsibility

| Layer | Owner | Data location |
|---|---|---|
| MyHRMSAdmin control center | platform `super_admin` | platform DB `admin_hrms` only |
| Tenant HR workspace | tenant HR roles | that tenant's dedicated PostgreSQL server |
| Employee / manager self-service | tenant roles | same tenant server |

Customer organizations are ordinary tenants created from Tenant Management, never the default organization and never the platform workspace.

## Frontend routes

| Route | Owner module | API namespace | Service | Status |
|---|---|---|---|---|
| `/login`, `/platform/login` | access | `/api/v1/auth` | auth | working |
| `/` (dashboard) | analytics | `/api/v1/employees` | employee | working |
| `/employees` | employees | `/api/v1/employees` | employee | working |
| `/organization` (nav) | organization | `/api/v1/organization` | organization | working |
| `/leave` | leave | `/api/v1/leave` | leave | working |
| `/attendance` | attendance | `/api/v1/attendance` | attendance | working |
| `/payroll` | payroll | `/api/v1/payroll` | payroll | working |
| `/recruitment` | recruitment | `/api/v1/recruitment` | recruitment | working |
| `/performance` | performance | `/api/v1/performance` | performance | working |
| `/learning` | learning | `/api/v1/learning` | learning | working |
| `/expenses` | expenses | `/api/v1/expenses` | expense | working |
| `/travel` | travel | `/api/v1/expenses/travel` | expense | working |
| `/assets` | assets | `/api/v1/assets` | organization | working |
| `/workforce` | workforce planning | `/api/v1/workforce` | organization | working |
| `/engagement` | engagement | `/api/v1/performance/recognitions`, `/engagement`, `/skills`, `/succession` | performance | working |
| `/benefits` | benefits | `/api/v1/payroll/benefits` | payroll | working |
| `/posh` | POSH cases | `/api/v1/servicedesk/posh-cases` | servicedesk | working (committee-only permissions) |
| `/documents` | documents + AI assistant | `/api/v1/documents`, `/api/v1/ai` | organization | working |
| `/forms` | dynamic forms | `/api/v1/forms` | organization | working |
| `/reports` | reports & dashboards | `/api/v1/reports`, `/api/v1/dashboards` | organization | working (fixed presets) |
| `/workflows` | workflow builder | `/api/v1/workflows`, `/api/v1/workflow-instances` | organization | working (JSON-defined steps) |
| `/servicedesk` | servicedesk | `/api/v1/servicedesk` | servicedesk | working |
| `/onboarding` | onboarding | `/api/v1/onboarding` | onboarding | working |
| `/notifications` | notifications | `/api/v1/notifications` | notification | working |
| `/access`, `/users` | access | `/api/v1/auth` | auth | working |
| `/settings`, `/theme` | platform UI config | none (client-side) | — | working |
| `/analytics` | analytics | `/api/v1/employees/analytics` | employee | working |
| `/platform` | platform | `/api/v1/platform` | organization | working; control center + org/server ops |

## Backend services (14, all registered in `shared.service_registry`)

gateway 8080, auth 8081, organization 8082, employee 8083, leave 8084,
notification 8085, attendance 8086, payroll 8087, recruitment 8088,
performance 8089, learning 8090, expense 8091, servicedesk 8092, onboarding 8093.
Each service verifies the JWT and tenant scope itself; the gateway routes only.

## Control plane tables (platform DB)

`org.tenants`, `shared.tenant_databases`, `shared.database_servers`,
`shared.provisioning_jobs`, `shared.tenant_migration_runs`,
`shared.tenant_subscription_plans`, `shared.tenant_resource_usage`,
`shared.tenant_infrastructure_events`, `shared.product_modules`,
`shared.module_features`, `shared.api_definitions`, `shared.service_registry`,
`shared.plan_modules`, `shared.tenant_features`, `shared.module_releases`,
`shared.api_metrics`, `shared.subscription_invoices`, `shared.support_tickets`,
`shared.support_access_grants`, `shared.platform_settings`.

Tenant HR tables (`emp.*`, `leave.*`, `att.*`, `payroll.*`, etc.) exist only in
each tenant's dedicated database.

## Implementation status

- Working: all 14 services, all frontend routes, dedicated server provisioning,
  encrypted credentials, dynamic routing, platform org/server operations,
  Module Studio, API Studio (CRUD + test console), Service Registry, feature
  registry, release history, entitlement checks, platform charts, Database
  Schema Designer (entity/column definitions, DDL preview, versioned migration
  generation and trusted apply to platform or one explicit tenant database),
  subscription plans, plan-module entitlements, tenant entitlement sync,
  server-side entitlement enforcement (403 before tenant DB access), an
  integration/webhook registry with encrypted secrets and signed test delivery,
  and a centralized semantic notification system (success/danger/warning/
  information/processing toasts, shared ConfirmDialog for destructive actions).
- Working (expansion pass): assets/assignments, workforce positions +
  contractors, engagement recognitions/surveys/skills/succession, benefits
  plans/enrollments, travel requests, POSH committee cases, versioned
  documents with e-sign requests, dynamic forms, saved reports/dashboards
  over fixed presets, JSON-defined multi-step workflows, employee CSV
  import/export, leave approval delegation, learning compliance calendar,
  notification templates (applied by the outbox worker), company
  timezone/locale/currency, PWA manifest, marketplace registry seeding with
  enable-time dependency/lifecycle validation, module manifest endpoint
  (`GET /api/v1/platform/studio/modules/{code}/manifest`), and the AI HR
  suite (policy assistant over tenant documents, document intelligence,
  resume extraction, NL reporting over presets, analytics explanation,
  letter drafts, workflow suggestions — all `ai.use`-gated and audit-logged).
- Partial: module/API generation writes real scaffolding and the studio
  compiles it before publication, but integrating a generated router into a
  running service and deploying remain developer steps; builders are
  JSON/form editors, not drag-and-drop canvases; generated API handlers
  cover single-resource CRUD patterns; invoices are recorded manually, no
  payment-provider integration; document binaries are stored in the tenant
  database (bytea, ~1.4 MB JSON-upload cap) pending S3-compatible storage;
  AI answers use an external provider only when `AI_API_URL` is configured,
  otherwise deterministic retrieval/templates are returned and labelled so.
- Not implemented: automated deployment pipeline, platform-wide RBAC
  editor, native mobile apps (responsive web + installable PWA instead),
  email/SMS notification channels, DocuSign-style external e-signatory
  countersigning (in-app tenant-user signing is implemented).
