# Target architecture (implemented)

8 deployable application components + 2 infrastructure services:

| # | Deployable | Port | Owns (internal modules) |
|---|-----------|------|--------------------------|
| 1 | api-gateway (`gateway`) | 8080 | Routing, rate limit, OpenAPI aggregation, correlation IDs. No business logic. |
| 2 | identity-access (`auth`) | 8081 | Authentication, sessions, MFA, SSO, tokens, password/lockout, roles & permissions (`auth.*`). |
| 3 | platform-control-plane (`organization`) | 8082 | Tenant lifecycle/provisioning, shared-server registry, subscriptions/billing, marketplace, platform settings/audit, support grants. Plus shared cross-domain tenant services not yet extracted (AI, forms/workflows/reports builders — see REMAINING_ISSUES). |
| 4 | people-workforce | 8083 | employee, leave, attendance, onboarding, workforce planning, locations/designations (extracted from organization). |
| 5 | talent-hiring | 8088 | recruitment, performance, learning. |
| 6 | finance-payroll | 8087 | payroll, expense (travel/benefits payroll-adjacent modules stay in their existing crates). |
| 7 | work-management | 8094 | projects, servicedesk, assets + documents (extracted from organization). |
| 8 | communications | 8085 | notification, connect (E2EE mail/chat). |

Infrastructure: PostgreSQL (one server; `admin_hrms` platform DB + one logical
database per tenant), Redis.

Every former per-domain service crate remains as an internal library module of
its merged binary (`api::domain_router`), so domain boundaries, permissions and
DB schema ownership are unchanged inside the deployables. Public API paths are
identical to the pre-consolidation services (436 operations; gateway prefixes
unchanged).
