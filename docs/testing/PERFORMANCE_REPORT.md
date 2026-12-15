# Performance report (build/deploy delta)

Measured image sizes after consolidation (docker images):
- gateway 43MB, communications 43.3MB, finance-payroll 46.1MB,
  work-management 46.3MB, talent-hiring 46.9MB, people-workforce 48MB,
  auth 45.7MB, organization 57.9MB.
- Removed 11 standalone images (employee, leave, attendance, onboarding,
  recruitment, performance, learning, payroll, expense, servicedesk,
  projects, notification, connect binaries).

Builds: 8 application images instead of 16; shared dependency layers reuse
the same builder cache (identical base stages). Runtime: fewer processes,
pools and health surfaces to operate; intra-binary module calls for
health/openapi; existing EMPLOYEE_URL HTTP calls remain (see
REMAINING_ISSUES) so latency characteristics are otherwise unchanged.
Precise build-time A/B was not measured (cache-warm environment); the
structural reduction is 16 → 8 build targets.
