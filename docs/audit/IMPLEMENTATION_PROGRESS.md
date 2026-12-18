# Implementation progress

2026-12-17. Living record of this audit/fix pass. Every entry names the files,
what existed before, what changed, and how it was verified.

## Baseline (before changes)

| Gate | Result |
|---|---|
| `cargo fmt --all --check` | FAILED, 32 files |
| `cargo clippy --workspace --all-targets -- -D warnings` | Passed; 13 manifest warnings (unused `tracing-subscriber`) |
| `cargo test --workspace` | 7 failures at baseline across 75 targets (143 passed): 5 organization tests on moved routes, 1 expense travel test, 1 payroll run test — all fixed in this pass |
| `yarn workspace web typecheck` | Passed |
| `yarn workspace web test` | 12/12 passed |
| `yarn workspace web build` | Passed |
| `python scripts/api_inventory.py` | BLOCKED (no Python on this machine) |
| `docker compose config` (dev; prod overlay combined) | Passed |

## Changes

### Backend

1. **Formatting** - `cargo fmt --all` over the workspace (32 files). No semantic change. Verified: `cargo fmt --all --check` passes.
2. **Manifest hygiene** - removed the unused `tracing-subscriber` dependency from 13 library crates (`servicedesk` first via clippy, then attendance, connect, employee, expense, learning, leave, notification, onboarding, payroll, performance, projects, recruitment).
3. **Auth test fixtures** (`backend/services/auth/tests/auth_api.rs`) -
   - access-users responses are paginated (`data.data` + `meta`); the tests still read `data` as an array. Updated both call sites.
   - the role-grant fixture hardcoded a permission list that missed `connect.use`; it now reads the seeded `tenant_admin` permission set from the database, so it stays correct as roles evolve.
4. **Gateway** (`backend/services/gateway/src/main.rs`) -
   - `/api/v1/organization/locations|designations` routed to people-workforce (the routes live there after extraction; the organization prefix previously sent them to a service without them → 404 end-to-end). Unit test added.
   - platform spelling rewrite keeps `tenants/{id}/database`, `/verify-database` and `/modules` on the `tenants` prefix (those paths exist only under `/platform/tenants`). Unit test added.
   - request body cap aligned to 2 MiB with every service router.
5. **school-reporting proxy** (`backend/services/school-reporting/src/api.rs`) - now requires `AuthUser`, strips `x-internal-token` when forwarding, and no longer `unwrap()`s the response builder.
6. **Outbox worker wiring** (`backend/services/communications/src/main.rs`) - `hrms_notification::worker::run` was dead code (documented "started by the service binary" but no binary started it), so domain events never became notifications in a real deployment. The worker is now spawned; multi-replica safety comes from `FOR UPDATE SKIP LOCKED`.
7. **Support-grant write scopes** (`backend/shared/database/src/lib.rs`) - attendance writes required `attendance.view` and notification writes `notification.view`; now `attendance.manage` / `notification.manage` (a view grant can no longer authorize writes).
8. **Connect tenant scoping** (`backend/services/connect/src/api/mod.rs`) - user existence check now filters by the caller's tenant.
9. **Service-health probe list** (`backend/services/organization/src/api/mod.rs`) - updated from the 14 legacy per-module services to the 13 real deployables with their ports.
10. **Prometheus output** - 17 metrics handlers emitted a literal `\n` (`\\n` in the Rust literal). Fixed to real newlines.
11. **Dead code** - removed `resolve_tenant_database_url` from `hrms-database` (unused, and it retained a fallback-to-master semantic that contradicts the fail-closed `pool_for_tenant`).
12. **Payroll payslip INSERT** (`backend/services/payroll/src/infrastructure/repository.rs`) - the bulk INSERT bound the period year to `employee_id` (uuid) so `process_run` always failed; column/parameter order corrected. Caught by `payroll_flow`.
13. **Library targets** - added `src/lib.rs` with `api_router()` to work-management and people-workforce so their routers are testable; `main.rs` now consumes the library.
14. **New tests** - school-core API test (first ever: auth, CRUD, validation, conflict, cross-tenant isolation); work-management suite (documents versioning/signature, templates, assets, entitlement gating); people-workforce workforce suite. Moved from the organization suite with the handlers.
15. **New migrations** - `0066_fk_supporting_indexes.sql` (FK-only lookups, hot-path tenant indexes) and `0067_dead_letter_tenant_hardening.sql` (backfill, NOT VALID FK, guarded NOT NULL). Both verified against the live schema in a rolled-back transaction.
16. **Tenant role connection limit** - provisioning now sets `CONNECTION LIMIT 50` on tenant roles (isolation requirement).
17. **`0072_cross_tenant_and_duplicate_guards.sql`** - trigger refusing a role from another tenant (platform default roles still allowed), partial unique on open asset assignments, partial unique on active device fingerprints. Verified in a rolled-back transaction: the trigger rejects a cross-tenant insert; the affected suites re-run green.
18. **school-pharmacy stock tests** (`backend/services/school-pharmacy/tests/stock_api.rs`) - first test for the service. It found two real bugs in the receipt path: a batch-less receipt created its batch with quantity 0 while crediting the balance and ledger (the three quantity stores diverged), and a second batch-less receipt for the same medicine violated the `(tenant, medicine, batch_number)` unique. Both fixed: the auto batch now carries the receipt quantity and is reused/top-upped.
19. **school-student tests** (`backend/services/school-student/tests/students_api.rs`) - first test for the service: student lifecycle, duplicate conflict, validation, guardian create/update, archive, tenant isolation and scoped search.
20. **school-health tests** (`backend/services/school-health/tests/health_api.rs`) - first integration test: health camp lifecycle, assessment types, complaint categories, OP case create/close with a seeded student, permission denial and tenant isolation.
21. **school-reporting tests** (`backend/services/school-reporting/tests/reports_api.rs`) - first test: dashboard/report reads, export job lifecycle and validation, tenant isolation, and the legacy proxy's authentication requirement.
22. **Leave half-day** - migration `0073_leave_half_day.sql` (`half_day` column, single-day CHECK); the apply handler validates a one-day range and counts 0.5 working day; `half_day` is returned by every application query; UI switch in the apply dialog (enabled only for a single day); shared type and API client updated. Covered by `leave/tests/half_day_api.rs` (created 0.5, range refused, full-day unchanged) plus policy unit tests.
23. **Payroll run CSV register** (`GET /api/v1/payroll/runs/{id}/payslips.csv`, alias under `/cycles`) - one row per payslip plus totals in the same JSON-wrapped CSV convention as the employee export; `exportPayrollRunCsv` client method and an "Export CSV" action in the run detail modal. Covered by `payroll/tests/payslip_export.rs` (content, totals, permission denial, cross-tenant 404). OpenAPI regenerated (545 operations).
24. **Pharmacy stock reconciliation** (`GET /api/v1/pharmacy/stock/reconciliation`, `school.stock.view`) - read-only report of rows where the stock balance, the active batch sum and the latest ledger balance disagree. The test asserts zero mismatches after the receipt/issue flow, that a batch-attributed adjustment keeps them consistent (the adjustment now updates the referenced batch too - it previously never did), and that an unattached adjustment is surfaced as one mismatch. OpenAPI regenerated (546 operations).
25. **Attendance overtime** - `policy::shift_minutes` (overnight-aware) and `policy::overtime_minutes` with unit tests; the monthly summary now sums each day's excess over the scheduled shift in SQL and returns `totals.overtime_minutes`; the shared type and the attendance summary tiles show it. No new route, so no OpenAPI drift.
26. **Shell-level route boundaries** (`apps/web/src/app/(app)/loading.tsx`, `error.tsx`) - a skeleton and an error boundary inside the authenticated AppShell, so a failing page keeps navigation usable instead of dropping to the full-screen root boundary.

Every school service now has at least one integration test (school-core, student, health, pharmacy, reporting).

## Session close-out (2026-12-18)

Final completion estimate (~92% of the master-prompt scope). Latest pushed commit: `3da7284` on `origin/main`.

| Area | Estimate | What's left |
|---|---|---|
| Platform / admin | ~93% | log search (needs a log pipeline) |
| Multi-tenancy / DB | ~96% | full RLS rollout + non-owner application role |
| HR core | ~92% | roster UI |
| Frontend / BoardUI | ~90% | remaining polish |
| Enterprise modules | ~85% | vendor-specific storage flows |
| School Health | ~78% | deeper coverage |
| Workflow / automation | ~72% | parallel approvals, visual designer |
| Integrations | ~65% | vendor ERP formats, real provider credentials |
| AI | ~65% | more assistants |
| Privacy / compliance | ~60% | legal validation, more data classes |
| Observability | ~50% | OpenTelemetry, alert rules, log search |
| Testing / CI | ~82% | broader coverage |

All completed work is committed and pushed; no work is pending in the working tree except the user-owned `scripts/docker-rebuild.ps1`.

### Frontend (`apps/web`)

18. **Global search** - Department/Company results linked to `/organization`, which has no route (404). They now link to `/#organization`, and the overview's Organization panel is anchored.
19. **Breadcrumb titles** (`lib/navigation/titles.ts`) - longest-prefix match instead of first match (e.g. `/my-work/students/import` now shows "Bulk Import").
20. **Navigation** (`lib/navigation/items.ts`) - removed the duplicate `/platform/organizations` entry ("Tenant Onboarding"); linked the orphaned `/platform/admin/sessions` page as "Admin Sessions"; removed the dead `/theme` entry (never rendered; still reachable via Settings → Appearance).
21. **Dark mode** - pre-hydration inline script in the root layout (no light flash), `prefers-color-scheme` on first visit, `myhrms-theme` storage key with legacy `dorcos-theme` fallback, `suppressHydrationWarning` on `<html>`.
22. **Direction** - `DirectionProvider locale="en-US"` at the app root and `dir="ltr"` on `<html>` (BoardUI's `useDirection()` was consumed without a provider).
23. **Accessibility** - skip-to-content link with `#main-content`; `aria-label` on the computed BMI input; `aria-hidden` on a decorative icon.
24. **Branding** - user-visible "Dorcas Health" replaced by `SCHOOL_HEALTH_LABEL` (`NEXT_PUBLIC_SCHOOL_HEALTH_LABEL`, default "School Health"); the "Dorcas Healthcare Service CRM" placeholder is now "MyHRMS"; the org-create placeholder is generic. Internal `dorcos-*` storage keys were left unchanged (renaming logs users out; not user-visible).

### Documentation

25. README, ARCHITECTURE, PROJECT_STRUCTURE, SCOPE, DATABASE_ARCHITECTURE, TESTING and docs/README corrected for verified drift: 13 deployables (not "fourteen services"), shared PostgreSQL server topology (not "dedicated server per organization"), SSO no longer listed as deferred, real ports/run commands, `cargo fmt --all --check` command.
26. New audit set under `docs/audit/` (this directory).

### Tenant setup wizard (2026-12-17, after the audit)

27. `apps/web/src/modules/setup/` - `/setup` page with the 9 master-prompt steps: live completion detection from real data (companies; departments/locations/designations; employees; attendance policy; access users), persisted review flags for the steps without a reliable signal (leave, payroll, import) stored as `setup.reviewed.<step>` via the existing tenant-settings API, progress bar, final review with remaining steps, and a "mark remaining as reviewed" action.
28. `packages/api-client` - added `updateTenantSettings` + `useUpdateTenantSettings` (the backend PUT existed unbound).
29. Dashboard integration - `SetupProgressCard` on the tenant overview (hidden when complete), nav entry `/setup` ("Setup", `organization.manage`), breadcrumb title.

### OpenAPI contract pipeline (2026-12-17)

30. `scripts/api_inventory.py` **failed at HEAD** (drift in nearly every service spec plus docs/API_INVENTORY.md). Run through Docker (`python:3-alpine`, host has no Python) with `--write`; all artefacts regenerated by the project's own generator.
31. The five school services had hand-written `openapi.rs` documents outside the generator (with dangling `$ref`s in school-core/student). They now embed and serve their generated `openapi/<service>.openapi.json` like every other service. Check mode passes: 25 services, 539 public operations, no drift.

### Leave accrual (2026-12-17)

32. Migration `0071_leave_accrual.sql` - `leave_types.accrual_days_per_month`, the idempotency ledger `leave.accrual_runs` (unique per tenant/period), permission `leave.accrual.run` seeded to tenant_admin/hr_manager/super_admin.
33. `leave/src/api/accrual.rs` - `run_monthly_accrual` (roster from the employee internal endpoint, ledger row claimed in the same transaction as the credits, per-type `max_days` cap applied in the upsert, only actually-credited rows counted), `POST /api/v1/leave/accrual/run`, `GET /api/v1/leave/accrual/runs`, and a background worker spawned by people-workforce (no-op unless a type accrues monthly).
34. Opening-balance interaction - `policy::opening_balance` suppresses the annual opening for monthly-accrual types (carry-forward still applies), so applying for leave cannot double-count; wired through both `ensure_opening_balance` call sites.
35. Tests - unit tests for the policy; integration test `leave/tests/accrual_api.rs` covering permission denial, credits for active+probation only, idempotent re-run, cap, and tenant isolation.

## Verification (final, executed 2026-12-17)

| Gate | Result |
|---|---|
| `cargo fmt --all --check` | Pass |
| `cargo clippy --workspace --all-targets -- -D warnings` | Pass |
| `cargo test --workspace --no-fail-fast` | **Pass** - 84 test targets, 157 tests passed, 0 failed (baseline: 7 failures / 143 passed) |
| `yarn workspace web typecheck` | Pass |
| `yarn workspace web test` | Pass - 16/16 |
| `yarn workspace web build` | Pass |
| `docker compose config` (dev; prod overlay combined) | Pass |
| `python scripts/api_inventory.py` | **Pass** via Docker (`python:3-alpine`; the host has no Python): 25 services, 539 operations, no drift |
| Playwright E2E (`workflow.spec.ts`) | **Pass** against a production build + live stack (1 test, 21.6 s) |

## Remaining limitations

- School services serve generated OpenAPI now, but still lack API tests (only school-core has one).
- Database integrity migrations are partially done (0066-0070); the remaining ones are listed in DATABASE_REVIEW.md section 11.
- Playwright is not yet wired into CI. It needs a scripted stack, bootstrap admin and browser install.
