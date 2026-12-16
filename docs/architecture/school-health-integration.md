# School Health Integration Design

## Integration Principles

1. **One identity, one authentication** — MyHRMS auth service is the sole identity provider. No separate School Health login, no separate users table, no duplicate employee identity.
2. **My Data / My Work navigation contexts** — The existing sidebar gains a context switcher. `MY DATA` (employee self-service: profile, attendance, leave, payslips, documents) and `MY WORK` (authorized business responsibilities: School Health dashboard, institutions, students, health, pharmacy, reports, admin, settings). The switch changes visible menus and URL context, not the authenticated session or tenant.
3. **Backend-enforced authorization** — Permissions checked in Rust services regardless of frontend context. Frontend visibility is UI-only.
4. **Tenant isolation** — School Health data lives in each tenant's dedicated database, in the `school` schema. Tenant resolved from JWT `tid`, never client-supplied.
5. **No cross-service database writes** — Services communicate via HTTP APIs or transactional outbox events.
6. **No new design system** — Reuse BoardUI, existing sidebar, toaster, confirmation dialogs, data tables.
7. **Medical data protection** — Health records protected with resource-level authorization; audit logs for medical record viewing/modification/export; no medical data in logs; short-lived signed document URLs.

## My Data vs My Work

### MY DATA (employee self-service, existing)
- My Profile
- My Personal Details
- My Attendance
- My Leave
- My Payslips
- My Documents
- My Benefits
- My Personal Notifications

These routes remain unchanged under `(app)/` — existing HRMS self-service.

### MY WORK (School Health + authorized business responsibilities)
New routes under `/my-work/*`:

| Route | Service | Permission |
|-------|---------|------------|
| `/my-work/dashboard` | School Reporting | `school.dashboard.view` |
| `/my-work/institutions` | School Core | `school.institutions.view` |
| `/my-work/academic-years` | School Core | `school.academic_years.view` |
| `/my-work/classes-sections` | School Core | `school.academic_structure.view` |
| `/my-work/students` | School Student | `school.students.view` |
| `/my-work/students/import` | School Student | `school.students.import` |
| `/my-work/health-camps` | School Health | `school.health_camps.view` |
| `/my-work/health-assessments` | School Health | `school.assessments.view` |
| `/my-work/op-cases` | School Health | `school.op_cases.view` |
| `/my-work/complaints` | School Health | `school.complaints.view` |
| `/my-work/medicines` | School Pharmacy | `school.medicines.view` |
| `/my-work/stock` | School Pharmacy | `school.stock.view` |
| `/my-work/stock/low-stock` | School Pharmacy | `school.stock.view` |
| `/my-work/stock/expiry` | School Pharmacy | `school.stock.view` |
| `/my-work/reports/institution-types` | School Reporting | `school.reports.view` |
| `/my-work/reports/health-room` | School Reporting | `school.health_records.view` |
| `/my-work/reports/health-camps` | School Reporting | `school.health_camps.view` |
| `/my-work/reports/medicines` | School Reporting | `school.medicines.view` |
| `/my-work/users` | Auth (existing) | `school.users.manage` |
| `/my-work/roles` | Auth (existing) | `school.roles.manage` |
| `/my-work/permissions` | Auth (existing) | `school.permissions.manage` |
| `/my-work/audit-logs` | Auth (existing) | `school.audit.view` |
| `/my-work/settings/organization` | Organization (existing) | `school.settings.manage` |

## Context Switcher Implementation

The sidebar header gains a segmented control: `MY DATA` | `MY WORK`.

- Stored in `localStorage` (`dorcos-work-context`) and reflected in URL (`?context=work` or `?context=data`) — survives refresh.
- Default: `MY WORK` for users with any `school.*` permission; `MY DATA` otherwise.
- Switching context replaces the sidebar sections; top bar and user menu remain.
- The backend does not track context — it's purely frontend routing. Authorization is per-endpoint regardless of context.

## Permission Model

New permission codes (added to `auth.permissions` seed, shared types, frontend PERMISSIONS):

```
school.dashboard.view
school.institutions.view, school.institutions.create, school.institutions.update, school.institutions.archive
school.academic_years.view, school.academic_years.manage
school.academic_structure.view, school.academic_structure.manage
school.students.view, school.students.create, school.students.update, school.students.archive, school.students.import
school.health_camps.view, school.health_camps.manage
school.assessments.view, school.assessments.manage
school.health_records.view, school.health_records.manage
school.op_cases.view, school.op_cases.manage
school.complaints.view, school.complaints.manage
school.medicines.view, school.medicines.manage
school.stock.view, school.stock.manage
school.reports.view, school.reports.export
school.users.manage, school.roles.manage, school.permissions.manage, school.audit.view, school.settings.manage
```

Suggested roles (configurable via existing auth roles infrastructure):
- **School Administrator** — all `school.*` permissions
- **Institution Administrator** — institution + student + health + stock view/manage within assigned institution
- **School Doctor** — assessments, health records, OP cases, complaints manage
- **School Nurse** — OP cases, health assessments, health camps manage
- **Health Camp Coordinator** — health camps, students view/manage
- **Pharmacy Manager** — medicines, stock manage
- **Pharmacy Operator** — stock view, issues/receipts manage
- **Reporting Analyst** — reports view, export
- **HR Administrator** — users, roles, permissions, audit, settings manage

Roles are assigned to existing `auth.users` via `auth.user_roles` — no duplicate identity.

## Resource-Level Authorization

| Resource | Scope rule |
|----------|-----------|
| Institution | Must belong to user's tenant; may be further scoped to assigned institutions |
| Student | Must belong to user's tenant; enrollment must be in an institution the user can access |
| Health record / Assessment | `school.health_records.view` required; doctor/nurse roles have broader access; plain staff may only see their own children/wards if guardian-linked |
| OP case | `school.op_cases.view` required; creator and assigned clinician have implicit access |
| Medicine / Stock | `school.medicines.view` / `school.stock.view`; `school.stock.manage` for mutations |
| Reports | Aggregate reports: `school.reports.view`; detailed medical exports: `school.health_records.view` + `school.reports.export` |

## Audit Events for Healthcare

All written to `shared.audit_logs` (existing table) with:
- `actor_id` — authenticated user
- `tenant_id` — from JWT
- `action` — e.g. `school.health_record.viewed`, `school.op_case.created`, `school.medicine_stock.issued`
- `entity_type` — `student_health_record`, `op_case`, `medicine`, `stock_transaction`, etc.
- `entity_id` — resource UUID
- `metadata` — JSON with non-sensitive context (no medical contents, no credentials)

Events:
- Medical record viewed
- Medical record created/modified
- Medical record archived/deleted
- Export initiated/downloaded
- Permission changed
- User assigned/unassigned to institution/role
- Stock issued/received/adjusted
- OP case opened/closed

## Data Protection

- **At rest**: PostgreSQL data at rest (platform-managed encryption); tenant credentials encrypted via `HRMS_SECRET_KEY`
- **In transit**: TLS for all service communication; JWT bearer over HTTPS
- **Document storage**: short-lived signed URLs; never expose raw storage paths
- **Logging**: never log medical record contents, credentials, or access tokens
- **Retention**: soft delete (`archived_at`) on students, institutions, OP cases; medical records retained per jurisdictional policy

## Events (Transactional Outbox)

| Event | Producer | Consumer |
|-------|----------|----------|
| `student.created` | School Student | Notifications (welcome), School Reporting (read model) |
| `student.enrolled` | School Student | School Health (eligibility), Notifications |
| `student.import.started` / `.completed` | School Student | Notifications to importer |
| `health.camp.created` / `.completed` | School Health | Notifications, School Reporting |
| `health.assessment.completed` | School Health | Notifications (follow-up required), Student health record update |
| `health.followup.required` | School Health | Notifications to clinician |
| `op_case.created` / `.closed` | School Health | Notifications, Pharmacy (medication linkage) |
| `medicine.stock.received` / `.issued` | School Pharmacy | Notifications (low stock), School Reporting |
| `medicine.stock.low` / `medicine.batch.expiring` | School Pharmacy | Notifications to pharmacy manager |

## Cross-Service Calls (Synchronous)

- **School Student → School Core**: validate institution, academic year, class, section exist during enrollment
- **School Health → School Pharmacy**: check medicine stock before issuing during OP case treatment
- **School Health → School Student**: verify student exists and is active before assessment/OP case
- **School Pharmacy → School Student**: verify student exists when issuing medicine to a student

All cross-service calls use the internal service token (`x-internal-token`) and pass explicit tenant scope.

---

## Implementation Addendum (2026-12-15)

The module is implemented in the MyHRMS monorepo on branch
`feat/school-health-integration`. Key adaptations from the master prompt,
driven by the existing platform architecture:

- **Five deployables** (`school-core`, `school-student`, `school-health`,
  `school-pharmacy`, `school-reporting`), mirroring the existing
  merged-deployable topology. The gateway routes by first path segment
  (`schools`, `students`, `health`, `pharmacy`, `reports`, plus `classes`,
  `sections`, `academic-years` into school-core). Public paths therefore use
  those prefixes (`/api/v1/schools/...`, `/api/v1/health/camps/...`) instead
  of the prompt's `/api/v1/school/...` spelling.
- **Module catalogue/entitlement/installation reuse the existing control
  plane**: `shared.product_modules`, `shared.tenant_module_assignments`
  (with `source`), `shared.plan_modules` and `shared.module_requests`. No
  parallel entitlement tables were created. `school_health` is seeded by
  migration `0063_school_permissions.sql` (published, backend_service
  `school-health`) and assigned to the tenant with slug `dorcas` only.
- **Provisioning model**: tenant databases receive the full migration set
  (`0059`–`0064`) during normal tenant provisioning. Module activation is
  the platform assignment, enforced fail-closed by
  `tenant_db_middleware` + `evaluate_module_entitlement` on every request.
  Disabling hides navigation and rejects APIs while preserving all data.
  A dedicated per-module provisioning job is therefore unnecessary; schema
  versioning rides the existing tenant migration runs.
- **Platform APIs** (organization service): `GET /platform/modules`,
  `GET /platform/tenants/{id}/modules`,
  `POST /platform/tenants/{id}/modules/{code}`,
  `POST /platform/modules/{code}/bulk` (explicit tenant list, per-tenant
  results), plus the pre-existing module-assignments PUT and module
  request workflow.
- **Student import** is JSON-row based end to end:
  create job → `POST .../imports/{id}/rows` (validated, duplicate-aware) →
  preview/errors → `confirm` (idempotent insert) / `retry`
  (re-validate + insert remaining). The web UI parses CSV client-side
  (XLSX upload is not implemented).
- **Pharmacy** is transactional with batch-level FEFO allocation on issue,
  idempotency keys on receipts/issues/adjustments, and negative-stock
  prevention. Low-stock/expiry are computed on read; background alert
  schedulers are not implemented.
- **Reports** are live SQL aggregates. Export jobs record intent
  (`school.report_exports`); asynchronous CSV/XLSX generation is not
  implemented.
- **Institution-level scoping**: handlers enforce tenant isolation and
  per-function permissions. Institution is a data filter, not yet a
  per-user access boundary — treat institution-scoped user mappings as a
  follow-up.

### Verification performed

- `cargo check --workspace --all-targets`, `cargo clippy` (`-D warnings`)
  and `cargo fmt --check` clean for the touched crates (Dockerised Rust,
  as this machine has no local toolchain).
- All 65 migrations apply cleanly on a fresh PostgreSQL 17.
- Unit tests: gateway routing (incl. school prefixes), database
  module/feature mapping (incl. school surfaces), school-health
  `parse_time` — passing. Pre-existing stale organization integration
  tests (5) still fail because they call routes that moved to merged
  deployables in an earlier consolidation; unrelated to this change.
- Live three-tenant smoke through the gateway (57 assertions): dorcas
  seeded-enabled, schoolb enabled independently via platform API, skyview
  blocked until bulk-enabled; CRUD for institutions/years/classes/
  sections/students/guardians/enrollments; import validation/idempotency;
  camps; seeded assessment types/templates (lazy-seeded per tenant);
  assessments; OP cases/followups; medicines/batches; FEFO issue;
  low-stock/expiry; reports; cross-tenant 404s; disable → 403 →
  re-enable with data intact; permission denial for limited roles.
- `yarn workspace web typecheck` and `next build` pass; all `/my-work/*`
  routes build.
