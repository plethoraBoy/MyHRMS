# API Inventory

## Existing API Conventions (All Services Follow These)

- Base path: `/api/v1/<domain>/...`
- Response envelope: `{ "data": <T>, "meta": { ... } }`
- Error envelope: `{ "error": { "code": "<CODE>", "message": "<text>" } }`
- Pagination query params: `page` (default 1), `per_page` (default 50, max 200)
- Auth: `Authorization: Bearer <JWT>` — verified by each service, not the gateway
- Tenant resolution: from JWT `tid` claim; never from client input
- Request ID: `x-request-id` header propagated end-to-end
- Internal calls: `x-internal-token` header for service-to-service
- OpenAPI: each service serves `/api/v1/<domain>/openapi.json`; gateway aggregates at `/openapi.json` (auth required)
- Content-Type: `application/json`
- Idempotency: `idempotency-key` header for mutations

## Existing Endpoints (Summary by Domain)

| Domain | Base path | Key endpoints |
|--------|-----------|---------------|
| auth | `/api/v1/auth` | login, refresh, me, sessions, MFA, access users/roles/permissions |
| sessions | `/api/v1/sessions` | (auth) |
| organization | `/api/v1/organization` | companies, departments, settings, modules, search |
| organizations | `/api/v1/organizations` | companies (alias) |
| employees | `/api/v1/employees` | list, get, create, status, analytics |
| leave | `/api/v1/leave` | types, balances, applications, decision |
| notifications | `/api/v1/notifications` | list, read, preferences |
| attendance | `/api/v1/attendance` | today, check-in, check-out, summary, corrections |
| payroll | `/api/v1/payroll` | components, salaries, runs, payslips |
| recruitment | `/api/v1/recruitment` | stages, requisitions, candidates, applications, interviews, offers |
| performance | `/api/v1/performance` | cycles, goals, reviews, competencies |
| learning | `/api/v1/learning` | courses, sessions, enrollments, certifications |
| expenses | `/api/v1/expenses` | categories, claims |
| servicedesk | `/api/v1/servicedesk` | categories, tickets, comments |
| onboarding | `/api/v1/onboarding` | templates, cases, tasks |
| projects | `/api/v1/projects` | projects, tasks, members, milestones |
| platform | `/api/v1/platform` | control plane (orgs, billing, modules, audit, support) |

## New School Health Endpoints

### 6.1 Institution APIs — School Core Service

| Method | Path | Description | Permission |
|--------|------|-------------|------------|
| GET | `/api/v1/schools` | List institutions (paginated, filtered, sorted) | `school.institutions.view` |
| POST | `/api/v1/schools` | Create institution | `school.institutions.create` |
| GET | `/api/v1/schools/:id` | Get institution details | `school.institutions.view` |
| PATCH | `/api/v1/schools/:id` | Update institution | `school.institutions.update` |
| DELETE | `/api/v1/schools/:id` | Archive institution | `school.institutions.archive` |
| GET | `/api/v1/schools/:id/academic-years` | List academic years for an institution | `school.academic_years.view` |
| POST | `/api/v1/schools/:id/academic-years` | Create academic year | `school.academic_years.manage` |
| GET | `/api/v1/academic-years/:id` | Get academic year | `school.academic_years.view` |
| PATCH | `/api/v1/academic-years/:id` | Update academic year | `school.academic_years.manage` |
| POST | `/api/v1/academic-years/:id/activate` | Activate an academic year | `school.academic_years.manage` |
| GET | `/api/v1/schools/:id/classes` | List classes | `school.academic_structure.view` |
| POST | `/api/v1/schools/:id/classes` | Create class | `school.academic_structure.manage` |
| PATCH | `/api/v1/classes/:id` | Update class | `school.academic_structure.manage` |
| GET | `/api/v1/classes/:id/sections` | List sections | `school.academic_structure.view` |
| POST | `/api/v1/classes/:id/sections` | Create section | `school.academic_structure.manage` |
| PATCH | `/api/v1/sections/:id` | Update section | `school.academic_structure.manage` |

### 6.2 Student APIs — School Student Service

| Method | Path | Description | Permission |
|--------|------|-------------|------------|
| GET | `/api/v1/students` | List students | `school.students.view` |
| POST | `/api/v1/students` | Register student | `school.students.create` |
| GET | `/api/v1/students/:id` | Get student | `school.students.view` |
| PATCH | `/api/v1/students/:id` | Update student | `school.students.update` |
| POST | `/api/v1/students/:id/archive` | Archive student | `school.students.archive` |
| GET | `/api/v1/students/:id/enrollments` | List enrollments | `school.students.view` |
| POST | `/api/v1/students/:id/enrollments` | Create enrollment | `school.students.create` |
| GET | `/api/v1/students/:id/guardians` | List guardians | `school.students.view` |
| POST | `/api/v1/students/:id/guardians` | Add guardian | `school.students.create` |
| PATCH | `/api/v1/students/:id/guardians/:guardian_id` | Update guardian | `school.students.update` |
| POST | `/api/v1/students/imports` | Start import job | `school.students.import` |
| GET | `/api/v1/students/imports` | List import jobs | `school.students.import` |
| GET | `/api/v1/students/imports/:id` | Get import job | `school.students.import` |
| GET | `/api/v1/students/imports/:id/errors` | Get import errors | `school.students.import` |
| POST | `/api/v1/students/imports/:id/confirm` | Confirm import | `school.students.import` |

### 6.3 Health APIs — School Health Service

| Method | Path | Description | Permission |
|--------|------|-------------|------------|
| GET | `/api/v1/health/camps` | List health camps | `school.health_camps.view` |
| POST | `/api/v1/health/camps` | Create health camp | `school.health_camps.manage` |
| GET | `/api/v1/health/camps/:id` | Get camp details | `school.health_camps.view` |
| PATCH | `/api/v1/health/camps/:id` | Update camp | `school.health_camps.manage` |
| POST | `/api/v1/health/camps/:id/students` | Add students to camp | `school.health_camps.manage` |
| POST | `/api/v1/health/camps/:id/complete` | Complete camp | `school.health_camps.manage` |
| GET | `/api/v1/health/assessments` | List assessments | `school.assessments.view` |
| POST | `/api/v1/health/assessments` | Create assessment | `school.assessments.manage` |
| GET | `/api/v1/health/assessments/:id` | Get assessment | `school.assessments.view` |
| PATCH | `/api/v1/health/assessments/:id` | Update assessment | `school.assessments.manage` |
| POST | `/api/v1/health/assessments/:id/publish` | Publish assessment | `school.assessments.manage` |
| GET | `/api/v1/students/:id/assessments` | Student's assessments | `school.health_records.view` |
| POST | `/api/v1/students/:id/assessments` | Record assessment for student | `school.assessments.manage` |
| GET | `/api/v1/students/:id/health-records` | Student health record | `school.health_records.view` |
| GET | `/api/v1/health/op-cases` | List OP cases | `school.op_cases.view` |
| POST | `/api/v1/health/op-cases` | Create OP case | `school.op_cases.manage` |
| GET | `/api/v1/health/op-cases/:id` | Get OP case | `school.op_cases.view` |
| PATCH | `/api/v1/health/op-cases/:id` | Update OP case | `school.op_cases.manage` |
| POST | `/api/v1/health/op-cases/:id/close` | Close OP case | `school.op_cases.manage` |
| GET | `/api/v1/health/complaints` | List complaints | `school.complaints.view` |
| POST | `/api/v1/health/complaints` | Create complaint category | `school.complaints.manage` |
| PATCH | `/api/v1/health/complaints/:id` | Update complaint | `school.complaints.manage` |

### 6.4 Pharmacy APIs — School Pharmacy Service

| Method | Path | Description | Permission |
|--------|------|-------------|------------|
| GET | `/api/v1/pharmacy/medicines` | List medicines | `school.medicines.view` |
| POST | `/api/v1/pharmacy/medicines` | Create medicine | `school.medicines.manage` |
| GET | `/api/v1/pharmacy/medicines/:id` | Get medicine | `school.medicines.view` |
| PATCH | `/api/v1/pharmacy/medicines/:id` | Update medicine | `school.medicines.manage` |
| GET | `/api/v1/pharmacy/stock` | Current stock balances | `school.stock.view` |
| GET | `/api/v1/pharmacy/stock/transactions` | Stock movement history | `school.stock.view` |
| POST | `/api/v1/pharmacy/stock/receipts` | Receive stock | `school.stock.manage` |
| POST | `/api/v1/pharmacy/stock/issues` | Issue stock | `school.stock.manage` |
| POST | `/api/v1/pharmacy/stock/adjustments` | Adjust stock | `school.stock.manage` |
| GET | `/api/v1/pharmacy/stock/low-stock` | Low stock alerts | `school.stock.view` |
| GET | `/api/v1/pharmacy/stock/expiry` | Expiry alerts | `school.stock.view` |
| GET | `/api/v1/pharmacy/medicines/:id/batches` | Medicine batches | `school.medicines.view` |

### 6.5 Reporting APIs — School Reporting Service

| Method | Path | Description | Permission |
|--------|------|-------------|------------|
| GET | `/api/v1/reports/dashboard` | Dashboard aggregates | `school.reports.view` |
| GET | `/api/v1/reports/institution-types` | Institution overview | `school.reports.view` |
| GET | `/api/v1/reports/health-room` | Health room report | `school.health_records.view` |
| GET | `/api/v1/reports/health-camps` | Health camp report | `school.health_camps.view` |
| GET | `/api/v1/reports/medicines` | Medicine report | `school.medicines.view` |
| POST | `/api/v1/reports/exports` | Start export job | `school.reports.export` |
| GET | `/api/v1/reports/exports/:id` | Get export status | `school.reports.export` |
| GET | `/api/v1/reports/exports/:id/download` | Download export file | `school.reports.export` |

### Total New Endpoints: ~55

## Gateway Routes to Add

In `backend/services/gateway/src/main.rs`, `routes` vec, add:
- `("schools", env_or("SCHOOL_CORE_URL", "http://school-core:8095"))`
- `("students", env_or("SCHOOL_STUDENT_URL", "http://school-student:8096"))`
- `("health", env_or("SCHOOL_HEALTH_URL", "http://school-health:8097"))`
- `("pharmacy", env_or("SCHOOL_PHARMACY_URL", "http://school-pharmacy:8098"))`
- `("reports", env_or("SCHOOL_REPORTING_URL", "http://school-reporting:8099"))`

In `DOC_SOURCES`, add OpenAPI entries for each new service.

## OpenAPI Specs to Create

| File | Service |
|------|---------|
| `docs/api/school-core.yaml` | School Core |
| `docs/api/school-student.yaml` | School Student |
| `docs/api/school-health.yaml` | School Health |
| `docs/api/school-pharmacy.yaml` | School Pharmacy |
| `docs/api/school-reporting.yaml` | School Reporting |

Each spec documents: endpoints, request/response schemas, auth, permission requirements, errors, pagination, filters, examples.
