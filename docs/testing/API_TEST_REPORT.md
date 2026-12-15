# API test report (consolidation smoke, executed)

Live smoke through the gateway with a platform-admin token — all passing:

- Direct `/healthz` 200 on all five merged ports (8083/8085/8087/8088/8094).
- Gateway list endpoints 200: employees, leave/requests alias, organization
  locations (extracted), workforce positions (extracted), payroll cycles
  alias, projects, assets (extracted), documents (extracted), connect
  conversations, notifications.
- Per-domain OpenAPI endpoints 200 through merged upstreams: employees, leave,
  attendance, onboarding, recruitment, performance, learning, payroll,
  expenses, projects, servicedesk, notifications, connect.
- Merged-crate OpenAPI (people-workforce, work-management) 200 and contains
  the extracted paths; aggregate `/openapi.json` contains assets/workforce/
  employees paths with no unavailable services.
