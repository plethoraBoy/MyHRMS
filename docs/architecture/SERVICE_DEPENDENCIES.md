# Service dependencies (after consolidation)

```
gateway ──► auth, organization, people-workforce, talent-hiring,
│           finance-payroll, work-management, communications
people-workforce ──► auth, organization (employee module adjunct calls),
                     itself (leave/attendance/onboarding → employee HTTP, see below)
talent-hiring / finance-payroll / work-management ──► people-workforce (EMPLOYEE_URL)
organization ──► postgres (provisioning), Docker host socket in dev only
all ──► postgres (per-tenant pools), redis (gateway limiter, tenant cache)
```

Known remaining internal HTTP (documented follow-up, still functional via
service DNS): leave, attendance, onboarding, payroll, expense, performance,
learning and servicedesk modules resolve employee data through `EMPLOYEE_URL`
HTTP calls inherited from the microservice era. Inside people-workforce those
are self-calls; across merged boundaries they are ordinary service calls.
Replacing them with direct in-process library queries is tracked in
REMAINING_ISSUES; no behavior change was made during consolidation.
