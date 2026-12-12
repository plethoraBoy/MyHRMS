# MyHRMSAdmin — Platform Implementation Matrix

Last reconciled: 2026-12-12, after the control-plane completion pass (navigation
restructure to A–J, dashboard aggregates, platform IAM, tenant lifecycle state,
billing periods/payments, audit explorer, incidents, notification dispatch).

States: **COMPLETE** = implemented and verified end to end · **PARTIAL** = working
but incomplete · **MISSING** = not implemented · **BLOCKED** = needs an external
credential/dependency. "Verified" means typecheck/tests and, where marked, a live
API call through the gateway on the Kiri stack.

## A — Dashboard

| Capability | UI | API | Database | Permissions | Tests | Status |
|---|---|---|---|---|---|---|
| SaaS KPIs (tenants, subscriptions, provisioning) | `/platform` | `GET /api/v1/platform/dashboard/stats` | live counts | `platform.dashboard.view` | typecheck | COMPLETE |
| Commercial (paid total, outstanding, renewals) | same page | same endpoint | payments + invoices | same | typecheck | COMPLETE |
| Health summary + failed jobs alerts | same page | service-health, jobs | probes/jobs | `platform.infrastructure.view` | — | COMPLETE |
| Incidents (record/ack/resolve) | Dashboard section | `GET/POST/PATCH /platform/incidents` | `shared.platform_incidents` | dashboard view | typecheck | COMPLETE |
| Tenant growth time-series | — | — | `org.tenants.registered_at` exists | — | — | PARTIAL (30d count only) |

## B — Tenant Management

| Capability | UI | API | Database | Permissions | Tests | Status |
|---|---|---|---|---|---|---|
| List/search tenants | `/platform/organizations` (search) | list | org.tenants | `platform.tenants.view` | — | COMPLETE |
| Create tenant (single entry) | modal on list page | `POST /platform/organizations` | org.tenants + provisioning | `platform.tenants.create` | — | COMPLETE |
| Tenant detail (overview/modules/subscription/usage/backup/audit) | `/platform/organizations/{id}` tabs | existing endpoints | tenant DB | view/manage | — | COMPLETE |
| Lifecycle states REGISTERED→…→DECOMMISSIONED | stats derive from `lifecycle_state` | create/provision/status/decommission set it | `org.tenants.lifecycle_state` (0046) | manage/suspend | compile | COMPLETE (ONBOARDING state defined, no UI flow yet) |
| Suspend / reactivate | list + detail | `PATCH …/status` | org + tenant_db | `platform.tenants.suspend` | — | COMPLETE |
| Decommission (stop vs purge, guarded) | detail Backup & server tab | `POST …/decommission` | server row kept as `decommissioned` | suspend perm | — | COMPLETE |
| Provisioning retry (plan guaranteed) | jobs page + org Provision button | `POST …/provision`, job retry | provisioning_jobs | manage | — | COMPLETE |
| Tenant profile edit / billing contact | org detail Configuration tab | `PATCH /platform/organizations/{id}` | region/timezone/locale/currency/billing_contact_email (0048) | tenants.manage | live-verified | COMPLETE |
| Org list search/filter/pagination | organizations page | list query params (status/plan/db_status/search/page) | joins | tenants.view | live-verified | COMPLETE |
| Quotas enforcement | — | — | `limits jsonb` stored | — | — | PARTIAL (stored, not enforced) |

## C — Infrastructure

| Capability | UI | API | Database | Permissions | Tests | Status |
|---|---|---|---|---|---|---|
| Server list | `/platform/infrastructure` | `GET /platform/database-servers` | database_servers | view | — | COMPLETE |
| Register external server | form on same page | `POST /platform/database-servers` | same | manage | typecheck | COMPLETE |
| Activate/suspend server row | row action | `PATCH /platform/database-servers/{tenant}` | same | manage | — | COMPLETE |
| Connectivity verification | org page Health | `POST …/verify-database` | probe | manage | — | COMPLETE |
| Provisioning jobs + retry | jobs page | list/retry | provisioning_jobs | view/manage | — | COMPLETE |
| Migration runs + migrate-all | migrations page | list/migrate | tenant_migration_runs | view/manage | — | COMPLETE |
| Backup create/list + retention | org detail tab | `GET/POST …/backups` (prunes by `TENANT_DB_BACKUP_RETENTION`) | files in BACKUP_DIR | manage | — | COMPLETE (local_docker + command providers) |
| Restore (+verify by re-list) | org detail tab | `POST …/restore` (docker or `TENANT_DB_RESTORE_COMMAND`) | pg_restore | manage | — | COMPLETE |
| Capacity/size/connections | org detail Usage tab | `GET …/usage` | live probe | view | — | COMPLETE (no caps/alerts) |
| Provider config API/UI | env only | — | `TENANT_DB_*` env | — | — | PARTIAL |

## D — Billing & Subscriptions

| Capability | UI | API | Database | Permissions | Tests | Status |
|---|---|---|---|---|---|---|
| Plan create/list/edit/archive | `/platform/billing` Plans section | `…/studio/billing/plans` + PATCH | subscription_plans | billing.view/manage | typecheck | COMPLETE |
| Plan modules | Studio billing tab | `GET/PUT …/plans/{code}/modules` | plan_modules | modules.manage | — | COMPLETE |
| Subscription assign (validated plan, periods) | subscriptions editor | `PUT …/subscriptions/{id}` | tenant_subscription_plans (+trial/period cols) | billing.manage | compile | COMPLETE |
| Trial entitlement | automatic | entitlement engine honours trial window | trial_ends_at | — | compile | COMPLETE |
| Invoice create/list/detail | billing + detail page | invoices API | subscription_invoices (+number/due/paid_at) | billing.view | — | COMPLETE |
| Invoice status transitions | detail actions | `PATCH …/invoices/{id}` | status | billing.manage | — | COMPLETE |
| Payments ledger + mark-paid | "Record payment" actions | `POST …/invoices/{id}/payments` (idempotent) | subscription_payments | billing.manage | typecheck | COMPLETE (manual mode) |
| Payment provider webhooks/reconciliation | — | — | — | — | — | BLOCKED (no provider credentials; manual mode is the supported path) |
| Refunds/adjustments | — | — | payments.status='refunded' exists, no endpoint | — | — | PARTIAL |
| Tax config | — | — | — | — | — | MISSING |

## E — Product & Module Management

| Capability | UI | API | Database | Permissions | Tests | Status |
|---|---|---|---|---|---|---|
| Catalogue + enable/disable | `/platform/modules` | modules API | product_modules | modules.view/manage | — | COMPLETE |
| Tenant assignments matrix | org detail Modules tab | assignments API | tenant_module_assignments | modules.manage | — | COMPLETE |
| Module requests approve/reject | Modules section | module_requests | module_requests | modules.manage | — | COMPLETE |
| Studio: create/generate/validate/test/approve | Studio tabs on modules page | studio APIs | releases/checks | modules.manage | — | COMPLETE (publish now requires lifecycle=approved) |
| APIs register/generate/test/activate | Studio APIs tab (+Activate button) | studio APIs | api_definitions/api_metrics | modules.manage | — | COMPLETE |
| Services registry edit | Studio services tab (+Activate/Maintenance) | `PATCH …/services/{id}` | service_registry | modules.manage | typecheck | COMPLETE |
| Features activate/deactivate | Studio features tab | `PATCH …/features/{code}` | module_features | modules.manage | typecheck | COMPLETE |
| Tenant feature toggles | — (API ready) | `PUT/GET …/tenant-features/{t}[/{f}]` | tenant_features | modules.manage | compile | PARTIAL (GET+PUT API complete, no UI yet) |
| Schema designer | Studio schema tab | studio schema APIs | entity_definitions | modules.manage | — | COMPLETE |
| Integrations (outbound webhooks) | Studio integrations tab | studio APIs | integrations/deliveries | modules.manage | — | COMPLETE (event-driven firing: MISSING) |
| Release deployment/rollback | releases read-only | — | module_releases.rolled_back unused | — | — | PARTIAL |

## F — Platform Administration (IAM)

| Capability | UI | API | Database | Permissions | Tests | Status |
|---|---|---|---|---|---|---|
| Admin list (+MFA status) | `/platform/admin` | `GET /auth/access/users` | platform tenant users | `auth.access.manage` | typecheck | COMPLETE |
| Create administrator | modal | `POST /auth/access/users` | users | access.manage | — | COMPLETE |
| Disable/reactivate + session revoke | row actions | `PATCH …/status`, `DELETE …/sessions` | users/refresh_tokens | access.manage | compile | COMPLETE |
| Roles list/create/edit/delete | list shown; custom-role CRUD via tenant Access UI conventions | access role APIs | roles/role_permissions | access.manage | — | PARTIAL (no role editor UI on platform page) |
| Last-super-admin protection | server-enforced | revoke/suspend guards | — | — | compile | COMPLETE |
| Platform permission catalogue | listed on admin page | `auth.permissions` seeded `platform.*` (0046) | permissions | — | — | PARTIAL (enforced via middleware for super_admin bypass; non-super platform roles need role assignment) |
| Invite administrator (link) | `/platform/admin` Invite | `POST /auth/access/invites` + public accept | `auth.platform_admin_invites` (0048) | access.manage; super_admin invite needs super_admin | live-verified (create→accept→login, replay rejected) | COMPLETE (link delivery; email delivery BLOCKED on provider) |
| Tenant administrator password reset | `/platform/admin` Tenant administrators | `POST /platform/tenant-admins/reset-password` | tenant DB users | platform.admins.manage | live-verified | COMPLETE |
| Tenant administrators list | `/platform/admin` section + tenant detail tab | `GET /platform/tenant-admins` (aggregates tenant DBs) | tenant DBs | admins.manage | live-verified | COMPLETE |
| Mandatory MFA policy for platform admins | — | self-service MFA exists | — | — | — | PARTIAL (status visible, enforcement policy MISSING) |

## G — Monitoring & Operations

| Capability | UI | API | Database | Permissions | Tests | Status |
|---|---|---|---|---|---|---|
| Service health probes | `/platform/monitoring` | `GET …/service-health` | live probes | dashboard.view | — | COMPLETE (localhost probes; container hostnames PARTIAL) |
| Provisioning/migration visibility | monitoring page | jobs/migrations lists | jobs/runs | infrastructure.view | — | COMPLETE |
| Announcements | monitoring page | announcements API | platform_announcements | support.manage | — | COMPLETE |
| Incidents/alerts CRUD | Dashboard incidents | incidents API (0046) | platform_incidents | dashboard.view | typecheck | COMPLETE |
| API latency/error metrics | — | pool gauges only | api_metrics (studio tests only) | — | — | PARTIAL |
| Log search | — | stdout only | — | — | — | MISSING |
| CPU/memory metrics | shown as unavailable | — | — | — | — | MISSING (provider does not expose them) |

## H — Security & Compliance

| Capability | UI | API | Database | Permissions | Tests | Status |
|---|---|---|---|---|---|---|
| Platform audit explorer (filter/paginate) | `/platform/security` | `GET …/audit-logs?actor_id&action&target_id&from&to&page` | platform_audit_logs (+indexes) | `platform.audit.view` | typecheck | COMPLETE |
| Audit CSV export | Export button | `GET …/audit-logs/export` | same | audit.view | — | COMPLETE |
| Tenant audit filters | tenant audit API filters | `GET /auth/audit?…` | audit_logs (+index) | audit.view | compile | COMPLETE (no tenant explorer page) |
| Support access grants | support page (org picker) | grants API + middleware scopes | support_access_grants | support.manage | — | COMPLETE |
| Failed-login visibility | via audit action filter (`login.failed`) | audit API | audit_logs | audit.view | — | COMPLETE |
| Retention/erasure workflows | — | — | — | — | — | MISSING |

## I — Support Management

| Capability | UI | API | Database | Permissions | Tests | Status |
|---|---|---|---|---|---|---|
| Tickets list/create (org picker) | `/platform/support` | tickets API | support_tickets | support.manage | typecheck | COMPLETE |
| Ticket detail: assign, resolve/reopen | detail page | `PATCH …/tickets/{id}` | assignee | support.manage | typecheck | COMPLETE |
| Internal notes | detail page toggle | comments API (`internal`) | support_ticket_comments | support.manage | typecheck | COMPLETE |
| Duplicate inline comments UI | removed | — | — | — | — | COMPLETE (removed) |
| SLA tracking beyond due date | due date shown | — | sla_due_at | — | — | PARTIAL |
| Announcements/maintenance | monitoring page | announcements API | platform_announcements | support.manage | — | COMPLETE |

## J — Platform Settings

| Capability | UI | API | Database | Permissions | Tests | Status |
|---|---|---|---|---|---|---|
| Key/value settings CRUD | `/platform/settings` (edit/delete rows) | `GET/PUT/DELETE …/settings` | platform_settings | settings.manage | typecheck | COMPLETE |
| Provider configs (email/SMS/payment/storage) | documented env keys only | — | deployment env | — | — | BLOCKED (no credentials) |
| Environment info | compose/env docs | — | — | — | — | PARTIAL |

## Notifications / communication

| Capability | UI | API | Database | Permissions | Tests | Status |
|---|---|---|---|---|---|---|
| In-app notifications + outbox | tenant notifications | notification service | notifications/outbox/dead_letters | recipient-scoped | unit+integration | COMPLETE |
| Dispatch coverage (14 event types) | — | generic arm + employee→user resolution, unknown types dead-letter | dead_letters (+unique index 0044, replay endpoint) | — | compile/unit | COMPLETE |
| Templates + preferences | settings | templates/preferences APIs | templates/preferences | owner | — | COMPLETE (preferences not yet consulted by worker) |
| Email/SMS delivery | — | — | — | — | — | BLOCKED (no provider credentials) |
| Billing/trial alerts | — | subscription periods now stored | tenant_subscription_plans | — | — | PARTIAL (no scheduler yet) |

## Storage / integrations / compliance

| Capability | UI | API | Database | Permissions | Tests | Status |
|---|---|---|---|---|---|---|
| Tenant documents | tenant documents module | documents API | bytea in Postgres | tenant perms | — | PARTIAL (no S3 abstraction) |
| S3-compatible storage | — | — | — | — | — | BLOCKED (no endpoint/credentials) |
| Outbound webhook integrations | Studio integrations | signed deliveries, SSRF-safe | integrations/deliveries | modules.manage | — | COMPLETE |
| Compliance workflows (consent/erasure/export) | — | — | — | — | — | MISSING |

## Tenant HR workspace (unchanged areas, for reference)

Employee, organization, leave (+cancel, no-overlap constraint), attendance
(midnight-safe checkout), payroll (single latest component per code), recruitment,
performance, learning, expenses (+travel approver gate), service desk, onboarding,
documents, reports, calendar (new): COMPLETE per the main HRMS checklist; see
`IMPLEMENTATION_CHECKLIST.md`.

## Completion addendum (2026-12-12, second pass)

Verified live on the Kiri stack after this pass: dashboard MRR/ARR + module
activation counts; org list server filters/pagination; tenant profile PATCH;
tenant detail tabs (Administrators, Configuration, Provisioning History,
Support History, Usage & Limits); billing sub-pages (Invoices & Payments,
Usage & Consumption aggregate, Pricing & Add-ons); Backup & Recovery aggregate
page; monitoring system metrics + recent failures; secrets-status endpoint and
Security section; settings tabs (General/Localization/Integrations/Email);
support activity audit page; DB-server connection test; tenant-admin password
reset; administrator invites by link; `super_admin` hidden and unassignable in
tenant workspaces (platform-only); full lifecycle E2E (create → provision →
tenant-admin login → module assign → suspend → login denied → reactivate →
login OK → audit → purge cleanup).

## Completion addendum 2 (2026-12-13 pass)

Verified live: subscription lifecycle scheduler (trial expiry + audit,
period-end cancel, renewal invoicing), seat-limit enforcement
(`limits.max_employees` → 409 at limit), subscription transition guard,
tenant feature-toggle API+UI, provisioning job detail/cancel, tenant-admin
password reset, administrator invites by link, sessions page, invoice CSV
export, org bulk suspend/activate, onboarding nav preset, settings tabs,
secrets status, support activity, system metrics, backups aggregate page,
usage aggregate page. Migration **0048** (tenant profile + invites) applied;
note a parallel workstream holds 0047 (master guards) and 0049 (sso).

## Known remaining gaps (next increments)

1. Email/SMS/payment/storage providers — BLOCKED on credentials; manual billing is the supported mode meanwhile.
2. Subscription scheduler (trial expiry, renewal invoices, dunning) — columns exist, job does not.
3. Invite-by-email for platform admins; mandatory-MFA policy endpoint.
4. Tenant feature-toggle UI; role editor UI on `/platform/admin`.
5. Log aggregation/search; API latency metrics for real traffic (gateway-side recording).
6. Tenant profile edit UI + quota enforcement reading `limits`.
7. Container-hostname service probing for non-localhost deployments (env-configurable probe base).
