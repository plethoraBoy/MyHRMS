# Service boundary map

2026-12-15. Fifteen deployable units (14 domain services + gateway).
Ports are the compose-internal ports; in `docker-compose.prod.yml` only
the gateway publishes a host port.

| Service | Port | Gateway prefix | Owns (schemas) | Talks to |
|---|---|---|---|---|
| gateway | 8080 | — (public entry) | nothing | all (proxy only) |
| auth | 8081 | `auth`, `sessions` | `auth.*`, tenant audit, SSO/MFA | tenant DBs via pools |
| organization | 8082 | `organization`, `organizations`, `platform`, `assets`, `workforce`, `documents`, `ai`, `forms`, `reports`, `dashboards`, `workflows`, `workflow-instances` | `org.*` + platform DB (`shared.*` control plane), documents, builders | tenant DBs; Docker/Kiri socket (dev provisioning only) |
| employee | 8083 | `employees` | `emp.*` | auth (provisioning), organization (company/limits) |
| leave | 8084 | `leave` | `leave.*` | employee (reporting lines) |
| notification | 8085 | `notifications` | `notify.*`, outbox consumer | — (reads `shared.outbox_events`) |
| attendance | 8086 | `attendance` | `att.*` | employee (scope resolution) |
| payroll | 8087 | `payroll` | `payroll.*` | employee (directory) |
| recruitment | 8088 | `recruitment` | `recruit.*` | — |
| performance | 8089 | `performance` | `perf.*` | employee (scope) |
| learning | 8090 | `learning` | `learn.*` | employee (scope) |
| expense | 8091 | `expenses` | `expense.*` (+ travel) | employee (scope) |
| servicedesk | 8092 | `servicedesk` | `servicedesk.*` (+ POSH) | employee (scope) |
| onboarding | 8093 | `onboarding` | `onboarding.*` | employee |
| projects | 8094 | `projects` | `proj.*` | same-DB `emp.employees` reads only |

## Boundary rules

- Writes stay inside the owning service; cross-service reads use
  `/internal/*` endpoints protected by `x-internal-token`, or same-tenant
  DB reads for reference data (employees) where the schema is shared by
  the tenant-database topology.
- Gateway aggregates are read-only fan-outs over the owners' scoped lists
  (aggregate OpenAPI, approval inbox); the gateway never decides access.
- The organization service is deliberately the largest: platform control
  plane + documents/workflows/AI/studio expansion domains. Extraction
  criteria (independent scaling/deployment/ownership) are not met for
  splitting these today; see `ARCHITECTURE.md`.
