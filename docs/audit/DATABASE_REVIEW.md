# Database review

Scope: `backend/migrations/` (65 SQL files, 0001–0065) plus the online schema of
the local PostgreSQL 17 stack. Reviewed 2026-12-17. Evidence is file/line based;
the schema is one ordered forward-only history applied to the platform database
and every tenant database.

Severity: **Critical** (data loss / security) · **High** · **Medium** · **Low** ·
**Pass**.

## Summary

| Area | Verdict |
|---|---|
| Inventory | **Pass** — 65 migrations, 0001–0065 contiguous, no gaps/duplicates, no truncated files |
| Tenant scoping | Strong overall; one nullable `tenant_id` regression (`notify.dead_letters`, added by 0053) |
| Constraints | All 177 tables have PKs; several missing UNIQUE/FK gaps (below) |
| Data types | **Pass** for money (`numeric` only) and timestamps (`timestamptz`); currency type and unvalidated status columns inconsistent |
| Destructive DDL | **Pass** — no `DROP TABLE`/`DROP COLUMN`/`TRUNCATE`; one intentional dedupe `DELETE` (0044) |
| Biggest risks | Customer-specific seed (`dorcas`) in 0063; non-concurrent index/constraint builds on hot tables; missing uniques on money-relevant tables |

## 1. Inventory

- 65 migrations, all `.sql` (plus `README.md`), `0001_init.sql` → `0065_query_performance_indexes.sql`.
- 4,027 lines; largest `0061_school_health.sql` (274), `0001_init.sql` (263), `0063_school_permissions.sql` (230).
- 177 `CREATE TABLE` statements across 17 schemas.
- Every file ends on a terminated statement (no truncation).
- Style drift (Low): `CREATE TABLE` is `IF NOT EXISTS` from 0014 onward but bare in 0001–0012 and 0059–0064.
- History-divergence hint (Medium): `0019_billing_modules.sql:27` comments “A parallel migration may have created these tables with an id primary key”.

## 2. Schema map

`shared` (platform control plane + cross-cutting), `org` (organisation + platform registry), `auth`, `emp`, `leave`, `notify`, `att`, `payroll`, `recruit`, `perf`, `learn`, `expense`, `servicedesk`, `onboarding`, `proj`, `connect`, `school`.

Module schemas do not match module names by design (`0037_marketplace_modules.sql` maps `backend_service`): assets/forms/workflows/documents live in `org`, engagement in `perf`, benefits in `payroll`, POSH in `servicedesk`, travel in `expense`, all school sub-domains in `school`. This makes per-module ownership hard to read (Medium, structural).

## 3. Duplicate / overlapping tables

| # | Overlap | Evidence | Severity |
|---|---|---|---|
| D1 | Two audit models with divergent shapes: `shared.audit_logs` vs `shared.platform_audit_logs` | 0001:188, 0014:14 | Medium (intentional split, shapes differ) |
| D2 | Two document stores: `org.documents` vs `school.student_documents` | 0034:30, 0060:82 | Low–Medium |
| D3 | Two support desks: `shared.support_tickets` vs `servicedesk.tickets` | 0020:2, 0010:15 | Low |
| D4 | Four settings stores: `shared.platform_settings`, `org.tenant_settings`, `school.institution_settings`, `att.policies` | 0021:3, 0040:41, 0059:66, 0004:50 | Medium |
| D5 | Guardian stored twice: `school.students.guardian_primary_*` columns and `school.student_guardians` table | 0060:20 vs 0060:47 | Medium |
| D6 | Institution address stored twice: columns on `school.institutions` and `school.institution_addresses` | 0059:15 vs 0059:33 | Medium |
| D7 | Over-layered entitlement tables (`product_modules`, `module_features`, `plan_modules`, `tenant_module_assignments`, `tenant_features`) | 0019, 0023, 0041 | Low |
| D8 | Three metadata-driven modelling mechanisms: employee custom fields, `shared.entity_definitions`, `org.dynamic_forms` | 0040, 0024, 0036 | Medium |
| D9 | Idempotency: central `shared.idempotency_keys` vs per-table `idempotency_key` columns | 0001:200, 0062 | Low |
| D13 | `emp.employees.designation` text vs `org.designations` master | 0055:20 | Medium |
| D14 | Stock quantity stored three ways: `school.medicine_batches.quantity`, `school.stock_balances.quantity` and the `school.stock_transactions` ledger | 0062:52, 80, 97 | **High** — no trigger keeps them in sync; concurrent issues can diverge them |
| D15 | Receipts/issues/adjustments stored both in dedicated tables and in `stock_transactions` | 0062:97 vs 117 | Medium |
| D16 | Health assessment data normalised (`school.health_assessment_results`) and JSONB (`school.health_assessments.results`) | 0061:96 vs 110 | Medium |
| D17 | OP-case complaint in `op_cases.complaint_id` and `op_case_complaints` | 0061:156, 207 | Medium |
| D18 | `recruit.applications.stage` free text vs `recruit.stages` catalogue (no FK/CHECK) | 0006:58 vs 5 | Medium |

## 4. Tenant scoping

All `school`, `proj`, `connect`, `att`, `payroll`, `learn`, `expense`, `servicedesk`, `onboarding` tables carry `tenant_id NOT NULL`, as do `emp.employees`, `leave.*` and `org.*` business tables.

Intentional nullable `tenant_id` (documented): `auth.roles` (NULL = platform role), `leave.leave_types` (NULL = default), `recruit.stages`, `perf.competencies`.

Needs attention:

| Table | Evidence | Assessment | Severity |
|---|---|---|---|
| `notify.dead_letters.tenant_id` | 0053:7 — nullable, no FK | Failure data that is not replayable when NULL; backfill only covered events still in the outbox | Medium |
| `auth.sso_states` | 0049:14 — stores `tenant_slug text`, no FK | Breaks if a tenant slug changes | Medium |
| `shared.tenant_infrastructure_events.tenant_id` | 0018:61 — nullable, no FK | Orphan infra events | Low |
| `shared.api_metrics.tenant_id` | 0023:99 | Acceptable for metrics | Low |
| `shared.integrations` / `webhook_deliveries` | 0028 — no `tenant_id` at all | Ambiguous if webhooks become tenant-configured | Low |

## 5. Missing constraints

- **Primary keys: Pass** (177/177).
- **Missing UNIQUE / integrity:**
  - `school.op_cases (tenant_id, case_number)` — case_number has a plain index only (0061:147) → duplicate case numbers (High).
  - `school.student_enrollments` active uniqueness (0060:64) → a student can be enrolled twice in one year (Medium).
  - `payroll.employee_salaries` overlapping periods (0005:27) → double-counting in payroll (High).
  - `org.asset_assignments` open-assignment partial unique (0031:26) (Low–Medium).
  - `perf.cycles (tenant_id, name)`, `connect.devices` fingerprint, `school.health_assessment_templates`, `leave.approval_delegations` overlap (Low).
  - Platform default rows with `tenant_id IS NULL`: `UNIQUE (tenant_id, name)` does not constrain them (NULLs are distinct) → duplicate global roles/leave types/stages/competencies possible (Medium).
- **Missing FKs (genuine):** `shared.plan_modules.plan`, `shared.tenant_subscription_plans.plan`, `shared.subscription_invoices.plan` → `subscription_plans(code)`; `shared.module_requests.module_code` → `product_modules`; `shared.api_definitions.permission` → `auth.permissions`; `org.tenants.owner_user_id` → `auth.users` (Medium).
- Cross-service `employee_id` columns without FKs are a documented policy (`0004_attendance.sql:1`), not defects (Low) — but the codebase is inconsistent: `0001_init.sql` does use cross-schema FKs.
- **Cross-tenant role assignment is not prevented:** `auth.user_roles` / `auth.user_permissions` have no constraint tying the user's tenant to the role's tenant (0001:70, 0012:4) (Medium).
- **No RLS anywhere:** tenant isolation is purely application-level (`WHERE tenant_id`). Deliberate architecture, but one missed predicate leaks data (Medium, architectural).
- ON DELETE inconsistency: early tenant tables and all `school.*` use bare `REFERENCES org.tenants(id)` while `0031+` use `ON DELETE CASCADE` (0059:10 vs 0031:7) — guarded decommission cleanup will fail on the former (Medium).

## 6. Indexes

- Redundant (Low): `leave.holidays` `holidays_tenant_date_idx` duplicates the UNIQUE index; `org.designations` `designations_tenant_idx` duplicates the UNIQUE index.
- Hot tables without composite `(tenant_id, …)` indexes (Medium): `perf.review_feedback`, `shared.outbox_events`, `proj.milestones`, `org.workflow_definitions`, `org.saved_reports`, `org.dashboards`, `org.document_signature_requests`.
- Missing FK-supporting indexes (Low–Medium): `auth.user_roles(role_id)`, `perf.review_feedback(review_id)`, `org.document_signature_requests(document_id)`, `org.workflow_instances(workflow_id)`, `auth.refresh_tokens(replaced_by)`, `leave.leave_balances(leave_type_id)`, `expense.items(category_id)`, `proj.tasks(assignee_employee_id)`, `connect.attachments(message_id)` and others.
- `0065` adds hot-path indexes with source-file documentation (good model), but the trigram indexes are not tenant-prefixed (Low).

## 7. Data types

- **Money: Pass** — every monetary column is `numeric`. Scales differ (2 vs 4) and `shared.tenant_resource_usage.value` is untyped (Low).
- **Timestamps: Pass** — all `timestamptz` except genuine `time` columns.
- Currency: `char(3)` in some tables, `text` in others (Low–Medium).
- Status columns: mostly `text + CHECK`; several platform tables have free-text status without CHECK (`shared.subscription_plans`, `integrations`, `module_features`, `api_definitions`, `entity_definitions`, `generated_migrations`, `provisioning_jobs`, `tenant_migration_runs`) (Medium).
- IDs: uuid surrogate keys with text natural keys; `bigserial` for append-only platform logs (acceptable).
- **Naming trap (Medium):** `school.students.student_id` is a text admission number while `student_id_ref` is the uuid FK everywhere else (0060:7 vs 37).
- **Credential column inconsistency (Medium–High):** `shared.tenant_databases.db_url text` (0014:6) can hold plaintext connection strings although policy says credentials are encrypted (`secret_ref`, 0018:2). Application code now writes `secret_ref` and clears `db_url`, but the column remains a footgun; deprecate it.

## 8. Migration safety

- **Destructive DDL: Pass.** Only data-deleting statement: `0044_dead_letter_dedupe.sql:3` (intentional dedupe before a unique index). `0029`/`0040` drop constraints only.
- **Lock/rewrite risks:**
  - `0065` builds 11 non-concurrent indexes on hot tables inside the migration transaction (High on large tenants).
  - `0045` `ADD CONSTRAINT … EXCLUDE USING gist` scans and locks `leave.leave_requests` (Medium–High).
  - `0050` `ADD COLUMN last_used_at timestamptz NOT NULL DEFAULT now()` rewrites `auth.refresh_tokens` (Medium).
  - `0046` volatile-default column additions and identity column on billing tables (Low–Medium, small tables).
- **Extension privileges: downgraded after verification.** `0045` (`btree_gist`) and `0065` (`pg_trgm`) `CREATE EXTENSION` are safe on PostgreSQL 17 with the current shared-Postgres role design: both extensions are marked `trusted` in `pg_available_extension_versions`, and the tenant role owns its database (CREATE privilege). This remains a portability note for managed providers that block extensions; new `CREATE EXTENSION` statements should still follow the `0018` `DO … EXCEPTION WHEN insufficient_privilege` pattern.

## 9. Ownership

One history means ALTERs always follow their CREATE; no out-of-order dependency found. Files routinely modify objects owned by earlier domain migrations (`0046` → `org.tenants`, `shared.tenant_subscription_plans`; `0053` reads `shared.outbox_events` to backfill `notify.dead_letters`). Structurally safe, but ownership is temporal rather than file-based (Low–Medium process risk).

## 10. Seeds / customer-specific data

- Catalogue/config seeds are normal (roles, modules, plans, marketplace).
- Business-data mutations inside migrations (Medium): `0027` (all tenants → `enterprise` plan), `0054` (projects module for all tenants), `0058` (connect module for all tenants), `0061` (school assessment templates for every tenant). `0056:16` also **overwrites** operator-configured `starter` plan price/currency.
- Platform registry rows (`product_modules`, `service_registry`, `api_definitions`, `subscription_plans`, `platform_audit_logs`, …) are inserted into every database the history runs on, including tenant databases, although `DATABASE_STANDARDS.md` says tenant DBs never hold the registry (Medium, structural).
- **Customer-specific seed (High):** `0063_school_permissions.sql:213–230` hardcodes tenant slug `dorcas` (module activation + audit metadata). No other customer name appears in the history.
  - Disposition: **accepted as historical, not edited.** Applied migrations are checksummed by sqlx; editing 0063 would break every existing database. The assignment is real customer data and is left in place; from now on module activation must go through the platform-admin assignment API. This is recorded so the hardcoding is not repeated and reviewers know it exists.

## 11. Recommended fixes (new migrations only, never edit applied ones)

Priorities reflect risk × value. Each is a separate new migration.

| # | Priority | Migration | Content |
|---|---|---|---|
| 1 | High | `0066_fk_supporting_indexes.sql` | **Implemented this pass** (FK-only lookups, hot-path tenant indexes, outbox tenant index) |
| 2 | High | `0067_dead_letter_tenant_hardening.sql` | **Implemented this pass** (backfill from outbox, NOT VALID FK, guarded NOT NULL) |
| 3 | High | next | `auth.sso_states.tenant_id` with backfill from slug |
| 4 | Medium | next | Partial unique indexes `WHERE tenant_id IS NULL` on `auth.roles(name)`, `leave.leave_types(code)`, `recruit.stages(key)`, `perf.competencies(name)` |
| 5 | High | next | `payroll.employee_salaries` overlap exclusion + `UNIQUE (tenant_id, employee_id, effective_from)` (dedupe first) |
| 6 | High | next | `UNIQUE (tenant_id, case_number)` on `school.op_cases` (dedupe first); active-enrollment uniqueness |
| 7 | High | next | Stock consistency trigger for `school` pharmacy quantities + non-negative CHECKs |
| 8 | Medium | next | FKs from plan/module references after orphan cleanup |
| 9 | Medium | `0072_cross_tenant_and_duplicate_guards.sql` | **Implemented this pass** (cross-tenant role-assignment trigger, open asset-assignment unique, active device fingerprint unique) |
| 10 | Low | next | Drop `holidays_tenant_date_idx`, `designations_tenant_idx` |
| 11 | Low | next | CHECK constraints on platform status columns; currency normalization |

Process fixes (no migration can undo history):

- Run heavy index builds out-of-band / concurrently for large tenants before deploying future migrations of that size.
- Stop seeding business data in migrations; module/plan assignment belongs to platform provisioning.
- Keep the `0018` extension-guard pattern for any future `CREATE EXTENSION`.
