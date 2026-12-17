# Final Architecture — MyHRMS + School Health Integration

## Overview

MyHRMS remains a multi-tenant HRMS platform. The School Health module is integrated under `MY WORK` in the existing Next.js shell, using the same authentication, tenant infrastructure, API gateway, and database topology. No separate application, login, or identity is created.

## Deployment Topology

```
Next.js 16 (apps/web, :3000)
  │ HTTPS + Bearer JWT
  ▼
API Gateway (hrms-gateway, :8080)
  ├── /api/v1/auth          → hrms-auth (:8081)
  ├── /api/v1/organization  → hrms-organization (:8082)
  ├── /api/v1/employees     → hrms-people-workforce (:8083)
  ├── /api/v1/leave         → hrms-people-workforce (:8083)
  ├── /api/v1/attendance    → hrms-people-workforce (:8083)
  ├── /api/v1/onboarding    → hrms-people-workforce (:8083)
  ├── /api/v1/payroll       → hrms-finance-payroll (:8087)
  ├── /api/v1/expenses      → hrms-finance-payroll (:8087)
  ├── /api/v1/recruitment   → hrms-talent-hiring (:8088)
  ├── /api/v1/performance   → hrms-talent-hiring (:8088)
  ├── /api/v1/learning      → hrms-talent-hiring (:8088)
  ├── /api/v1/servicedesk   → hrms-work-management (:8094)
  ├── /api/v1/projects      → hrms-work-management (:8094)
  ├── /api/v1/assets        → hrms-work-management (:8094)
  ├── /api/v1/documents     → hrms-work-management (:8094)
  ├── /api/v1/notifications → hrms-communications (:8085)
  ├── /api/v1/connect       → hrms-communications (:8085)
  ├── /api/v1/schools       → hrms-school-core (:8095)   [NEW]
  ├── /api/v1/students      → hrms-school-student (:8096) [NEW]
  ├── /api/v1/health        → hrms-school-health (:8097)  [NEW]
  ├── /api/v1/pharmacy      → hrms-school-pharmacy (:8098) [NEW]
  └── /api/v1/reports       → hrms-school-reporting (:8099) [NEW]

PostgreSQL 17:
  ├─ Platform DB (hrms): control plane, tenant registry, entitlements
  └─ Tenant DB per organization: business data incl. school.* schema

Redis 7: gateway rate limiting
```

## Frontend Navigation Architecture

```
Sidebar context switcher: [MY DATA] [MY WORK]

MY DATA (existing, unchanged)
├── /                    Overview
├── /employees           Employees
├── /attendance          Attendance
├── /leave               Leave
├── /payroll             Payslips
├── /documents           Documents
└── /settings            Account settings

MY WORK (School Health + business)
├── /my-work/dashboard                    Dashboard
├── /my-work/institutions                 Institutions
├── /my-work/academic-years               Academic Years
├── /my-work/classes-sections             Classes & Sections
├── /my-work/students                     Students
├── /my-work/students/import              Bulk Import
├── /my-work/health-camps                 Health Camps
├── /my-work/health-assessments           Health Assessments
├── /my-work/op-cases                     OP Cases
├── /my-work/complaints                   Complaint Master
├── /my-work/medicines                    Medicines
├── /my-work/stock                        Stock
├── /my-work/stock/low-stock              Low Stock Alerts
├── /my-work/stock/expiry                 Expiry Alerts
├── /my-work/reports/institution-types    Institution Overview
├── /my-work/reports/health-room          Health Room Report
├── /my-work/reports/health-camps         Health Camp Report
├── /my-work/reports/medicines            Medicine Report
├── /my-work/users                        Users
├── /my-work/roles                        Roles
├── /my-work/permissions                  Permissions
├── /my-work/audit-logs                   Audit Logs
└── /my-work/settings/organization        Organization Settings
```

## Backend Service Architecture

### Reused services (unchanged code)
- **auth** — identity, JWT, roles, permissions, MFA, sessions
- **organization** — companies, departments, platform control plane, tenant settings
- **people-workforce** — employee, leave, attendance, onboarding
- **talent-hiring** — recruitment, performance, learning
- **finance-payroll** — payroll, expenses
- **work-management** — projects, service desk, assets, documents
- **communications** — notifications, outbox consumer
- **gateway** — routing, CORS, rate limiting, OpenAPI aggregate

### New services (created)
- **hrms-school-core** (:8095) — institutions, academic years, terms, classes, sections
- **hrms-school-student** (:8096) — students, guardians, enrollments, import
- **hrms-school-health** (:8097) — camps, assessments, OP cases, complaints, followups
- **hrms-school-pharmacy** (:8098) — medicines, batches, stock, alerts
- **hrms-school-reporting** (:8099) — dashboard, reports, exports

Each new service:
- Owns its `school.*` tables in the tenant database
- Connects to platform DB for tenant pool resolution
- Runs migrations at startup
- Verifies JWT + permissions in every handler
- Emits events to `shared.outbox_events`
- Serves its own OpenAPI spec

## Database Architecture

```
Platform DB (hrms):
  shared.*          outbox, audit, idempotency, provisioning, entitlements
  org.tenants       tenant registry

Tenant DB (<slug>_tenant_hrms):
  org.*             tenants (replica), companies, departments
  auth.*            users, roles, permissions, user_roles, role_permissions
  emp.*             employees (HRMS staff, incl. school staff)
  leave/att/payroll/...  existing HRMS domains
  school.*          [NEW] School Health domain tables
    institutions, institution_addresses, institution_contacts, institution_settings
    academic_years, academic_terms, classes, sections
    students, student_identifiers, student_guardians, student_enrollments, student_documents
    student_import_jobs, student_import_rows
    health_camps, health_camp_participants
    health_assessment_types, health_assessment_templates, health_assessment_template_versions
    health_assessments, health_assessment_results
    student_health_records
    op_cases, op_case_complaints, op_case_treatments
    complaint_categories, health_followups
    medicines, medicine_categories, medicine_batches
    inventory_locations, stock_balances, stock_transactions
    stock_receipts, stock_issues, stock_adjustments, stock_alert_rules
  shared.*          outbox_events, audit_logs, idempotency_keys
```

## Authorization Architecture

- **JWT claims**: `sub` (user id), `tid` (tenant id), `roles`, `perms`
- **Backend enforcement**: `hrms_security::require(&user, "school.*")` in every School Health handler
- **Tenant resolution**: `tenant_db_middleware` swaps DB pool based on `claims.tid`
- **Row-level**: every `school.*` query filters `tenant_id`
- **Institution scope**: user may be assigned to specific institutions; cross-institution denied
- **Medical records**: `school.health_records.view` required; resource ownership checked for OP cases/assessments

## Audit Architecture

- All audit events to `shared.audit_logs` (existing table)
- Medical events: view, create, modify, archive, export
- Actor, tenant, institution, resource, timestamp, request ID, action, result
- No medical contents in audit metadata
- Platform audit logs (`shared.platform_audit_logs`) for control-plane actions

## Event Architecture

- Transactional outbox: `shared.outbox_events` in each tenant DB
- Events: student.*, health.*, op_case.*, medicine.*
- Consumers: notification service, School Reporting read models
- Idempotent consumers, dead-letter handling via existing infrastructure

## Security Architecture

- No client-supplied tenant IDs
- No duplicate authentication
- No medical data in `emp.employees`
- Short-lived signed document URLs
- TLS everywhere, JWT HS256 with strong secret
- Argon2id password hashing
- Rate limiting at gateway
- `x-internal-token` for service-to-service
