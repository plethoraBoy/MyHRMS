# Service Inventory

## Existing Services (Reused, Unchanged)

| Service | Binary | Port | Responsibility | Relevance to School Health |
|---------|--------|------|----------------|---------------------------|
| auth | `hrms-auth` | 8081 | Identity, authn, authz, MFA, sessions, audit | Reuse — same JWT, same users, no new login |
| organization | `hrms-organization` | 8082 | Companies, departments, platform control plane | Reuse — tenant/org management, platform settings |
| people-workforce | `hrms-people-workforce` | 8083 | Employee, leave, attendance, onboarding | Reuse — employee identity for school staff |
| talent-hiring | `hrms-talent-hiring` | 8088 | Recruitment, performance, learning | Not directly used |
| finance-payroll | `hrms-finance-payroll` | 8087 | Payroll, expenses | Not directly used |
| work-management | `hrms-work-management` | 8094 | Projects, service desk, assets, documents | Reuse patterns for document storage |
| communications | `hrms-communications` | 8085 | Notifications, outbox consumer | Reuse — notifications for alerts |
| gateway | `hrms-gateway` | 8080 | Routing, CORS, rate limit, request id, OpenAPI aggregate | Extend — add School Health routes |

## Shared Crates (Reused, Unchanged)

| Crate | Path | Responsibility |
|-------|------|----------------|
| hrms-common | `backend/shared/common/` | `ApiError`, `ApiResponse`, pagination, validation, logging middleware |
| hrms-database | `backend/shared/database/` | Connection pools, tenant routing, migrations, outbox, entitlement engine |
| hrms-security | `backend/shared/security/` | JWT, `AuthUser`, `require()`, Argon2id, `InternalAuth` |

## Frontend Packages (Reused, Extended)

| Package | Path | Responsibility |
|---------|------|----------------|
| ui (BoardUI) | `packages/ui/` | Design system primitives, patterns, data table, forms |
| shared | `packages/shared/` | Domain types, permission codes, formatters |
| api-client | `packages/api-client/` | Typed gateway client + TanStack Query hooks |

## Frontend App (Reused, Extended)

| Layer | Path | Responsibility |
|-------|------|----------------|
| Routes | `apps/web/src/app/` | App Router pages |
| Shell | `apps/web/src/components/app-shell.tsx` | Sidebar, top bar, mobile nav |
| Navigation config | `apps/web/src/lib/navigation/` | `NAV_SECTIONS`, guards, titles |
| Stores | `apps/web/src/stores/` | Zustand auth session store |
| Modules | `apps/web/src/modules/` | Per-domain feature components |

## New Services to Create (School Health Domain)

Per the target architecture in the implementation prompt, School Health is organized into 5 logical services. Given the existing repository's deployment model (8 merged binaries), the School Health services will be deployed as **new standalone service binaries** to avoid modifying existing merged binaries and to preserve the "no monolith" rule.

| Service | Crate | Port | Domain | Tables owned |
|---------|-------|------|--------|--------------|
| School Core | `hrms-school-core` | 8095 | Institutions, academic years, classes, sections | `school.institutions`, `school.institution_addresses`, `school.institution_contacts`, `school.institution_settings`, `school.academic_years`, `school.academic_terms`, `school.classes`, `school.sections` |
| School Student | `hrms-school-student` | 8096 | Student registration, enrollment, guardians, import | `school.students`, `school.student_identifiers`, `school.student_guardians`, `school.student_enrollments`, `school.student_documents`, `school.student_import_jobs`, `school.student_import_rows` |
| School Health | `hrms-school-health` | 8097 | Health camps, assessments, OP cases, complaints | `school.health_camps`, `school.health_camp_participants`, `school.health_assessment_types`, `school.health_assessment_templates`, `school.health_assessment_template_versions`, `school.health_assessments`, `school.health_assessment_results`, `school.student_health_records`, `school.op_cases`, `school.op_case_complaints`, `school.op_case_treatments`, `school.complaint_categories`, `school.health_followups` |
| School Pharmacy | `hrms-school-pharmacy` | 8098 | Medicine catalogue, stock, batches | `school.medicines`, `school.medicine_categories`, `school.medicine_batches`, `school.inventory_locations`, `school.stock_balances`, `school.stock_transactions`, `school.stock_receipts`, `school.stock_issues`, `school.stock_adjustments`, `school.stock_alert_rules` |
| School Reporting | `hrms-school-reporting` | 8099 | Reports, dashboard aggregates, exports | Read models built from authorized internal API calls (no cross-service DB writes) |

## Service-to-Service Communication

- **Synchronous (direct HTTP)**: Operations requiring immediate responses (e.g., pharmacy stock issue during OP case treatment calls Pharmacy Service; student enrollment validates against School Core academic year)
- **Asynchronous (transactional outbox)**: `shared.outbox_events` in each tenant database; consumers are idempotent
- **Events**: `student.created`, `student.enrolled`, `health.camp.created`, `health.camp.completed`, `health.assessment.completed`, `health.followup.required`, `op_case.created`, `op_case.closed`, `medicine.stock.received`, `medicine.stock.issued`, `medicine.stock.low`, `medicine.batch.expiring`

## Deployment Boundaries

- Each new service is its own `Cargo.toml` binary with `src/main.rs`, `src/lib.rs`, `src/api.rs`, `src/openapi.rs`
- Each service connects to the platform database for tenant pool resolution and to the tenant database for business data
- Each service runs migrations at startup (`sqlx::migrate!`)
- Gateway routes `/api/v1/schools`, `/api/v1/students`, `/api/v1/health`, `/api/v1/pharmacy`, `/api/v1/reports` to the owning service
- Ports 8095–8099 assigned (8080–8094 are existing; no conflicts)
