# All-in-one product architecture

2026-12-15. One product, two workspaces, one gateway:

```
Tenant workspace (HRMS) ─┐
                         ├─ HTTPS + Bearer JWT → API gateway (:8080)
MyHRMSAdmin (platform) ──┘        │  routing · CORS · rate limit · request/trace ids
                                  ├─ auth :8081          identity, sessions, RBAC, SSO/MFA
                                  ├─ organization :8082  companies/departments + platform control plane,
                                  │                      documents, workflows, AI suite, studio
                                  ├─ employee :8083      employee lifecycle, history, custom fields
                                  ├─ leave :8084         leave, holidays, balances, delegations
                                  ├─ notification :8085  outbox consumer, in-app center, dead letters
                                  ├─ attendance :8086     check-in/out, corrections, policy
                                  ├─ payroll :8087        runs, payslips, benefits
                                  ├─ recruitment :8088    requisitions → offers
                                  ├─ performance :8089    cycles, goals, reviews, engagement, skills
                                  ├─ learning :8090       programs, courses, enrollments, certifications
                                  ├─ expense :8091        claims + travel
                                  ├─ servicedesk :8092    tickets + confidential POSH cases
                                  ├─ onboarding :8093     templates, cases, tasks
                                  └─ projects :8094       projects, members, tasks, milestones
                                           │
                        PostgreSQL (admin_hrms platform DB + one dedicated DB per tenant)
                        Redis (gateway rate limiting)
```

## Boundaries that must not blur

- **MyHRMSAdmin** (platform tenant `platform`, `super_admin` role) manages
  tenants, provisioning, billing, modules and support. It is not an HR
  workspace; tenant HR panels are hidden from it and vice versa.
- **Tenant routing** always derives the database from the signed JWT tenant
  claim (`TenantPools`), never from request input. Platform endpoints
  additionally require a super_admin *of the platform tenant*
  (`require_platform`), checked against the registry.
- **Entitlements** (`module_for_path` + `evaluate_module_entitlement`) run
  in `tenant_db_middleware` for every service: a disabled module answers
  403 even when called directly. Disabling never deletes tenant data.
- **Cross-service reads** go through `/internal/*` HTTP endpoints with the
  internal token; writes stay inside the owning service. Domain events use
  the transactional outbox (`shared.outbox_events`) consumed idempotently
  by the notification service.
- **Expansion domains** (documents, workflows, workforce planning, AI
  suite, studio) live inside the organization service by design; see
  `SERVICE_BOUNDARY_MAP.md` before proposing extraction.

## Product domains

Core HR (identity, organization, employees, leave, attendance, payroll,
performance, learning, expenses, documents, notifications, onboarding),
operations (recruitment, service desk/POSH, projects), and the platform
control plane (tenants, provisioning, billing, modules, support, audit).
Finance beyond payroll/expenses (GL, AP/AR), procurement, CRM, and
inventory are **roadmap** domains (`PRODUCT_ROADMAP.md`), not stubbed
pages. See `COMPLETE_PRODUCT_CATALOGUE.md`.
