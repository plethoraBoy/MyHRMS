# API migration mapping

Public paths are **unchanged**. The gateway prefixes all map identically;
only upstream targets changed:

| Prefix | Before | After |
|---|---|---|
| /api/v1/employees, /leave, /attendance, /onboarding, /workforce | employee/leave/attendance/onboarding/organization services | people-workforce:8083 |
| /api/v1/organization/locations, /organization/designations | organization | people-workforce:8083 |
| /api/v1/recruitment, /performance, /learning | respective services | talent-hiring:8088 |
| /api/v1/payroll, /expenses | respective services | finance-payroll:8087 |
| /api/v1/projects, /servicedesk, /assets, /documents | respective + organization | work-management:8094 |
| /api/v1/notifications, /connect | respective services | communications:8085 |
| /api/v1/auth, /sessions | auth | auth:8081 (unchanged) |
| /api/v1/platform, /organizations, /organization (remaining), /ai, /forms, /reports, /dashboards, /workflows | organization | organization:8082 (unchanged) |

Operation count before and after: 436 (scripts/api_inventory.py --write, no drift).
Aggregate OpenAPI at gateway `/openapi.json` additionally includes the five
merged-crate specs (extracted module paths). Compatibility: existing frontend
calls require no changes.
