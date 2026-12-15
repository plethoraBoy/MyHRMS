# Service inventory (pre-consolidation, audited)

16 application deployables, each a standalone Rust binary with own Dockerfile,
port, health/OpenAPI boilerplate, and duplicated router construction:

gateway (8080), auth (8081), organization (8082), employee (8083), leave (8084),
notification (8085), attendance (8086), payroll (8087), recruitment (8088),
performance (8089), learning (8090), expense (8091), servicedesk (8092),
onboarding (8093), projects (8094), connect (8095). Plus postgres + redis.

Boilerplate duplication found in every domain service: health endpoints,
metrics, embedded OpenAPI, tenant-pool middleware wiring, JWT/internal-token
plumbing (~40 lines/router). Inter-service HTTP: employee data fetched over
HTTP by leave/attendance/onboarding/payroll/expense/performance/learning/
servicedesk (`EMPLOYEE_URL`); employee module calls auth/organization.
The organization service additionally hosted tenant domains (assets,
workforce, locations/designations, documents) alongside the platform control
plane (see DUPLICATION_REPORT.md in the generated API inventory for the full
route-level picture: docs/API_INVENTORY.md, 436 public operations).
