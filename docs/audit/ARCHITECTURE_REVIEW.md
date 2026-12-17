# Architecture review

2026-12-17. Assesses the current architecture against the product vision
(four layers: MyHRMSAdmin control plane, HR core, enterprise modules,
intelligence) using the code as evidence.

## Current shape

```
Browser (Next.js 16 / BoardUI)
   │  Bearer JWT (HS256, tenant `tid` claim)
   ▼
API gateway :8080  ─ routing, CORS allowlist, Redis rate limit, request ids, OpenAPI aggregation
   │
   ├── auth :8081            identity, sessions, MFA, SSO, RBAC
   ├── organization :8082    org masters + platform control plane (tenants, billing, modules, support)
   ├── people-workforce :8083 employee, leave, attendance, onboarding, workforce, locations
   ├── communications :8085  notifications (outbox consumer), connect
   ├── finance-payroll :8087 payroll, expenses
   ├── talent-hiring :8088   recruitment, performance, learning
   ├── work-management :8094 projects, service desk, assets, documents
   └── school-* :8095–8099   School Health suite
   │
   ▼
PostgreSQL 17 (one server): admin_hrms platform DB + one logical DB per tenant
Redis 7 (rate limit, tenant cache)
```

## What the architecture gets right

1. **Control plane separation.** Platform data (tenant registry, billing,
   modules, support, platform audit) lives in the platform database; tenant
   business records live in tenant databases. `verify_tenant_database`
   refuses a tenant DB that contains another tenant's registry row.
2. **Tenant identity from the signed token only.** `AuthUser` derives the
   tenant from the JWT claim; support access uses explicit time-limited grants
   with scope checks and audit; the effective tenant is set by middleware, never
   by request input.
3. **Fail-closed routing.** Suspended/failed/provisioning mappings produce
   errors; unmapped tenants are refused in production (explicit opt-in for
   legacy dev). Pool revalidation every 5 s bounds suspension latency.
4. **Per-tenant credentials.** Dedicated role per tenant, encrypted at rest
   (pgcrypto), rotation support via a previous key. Provider abstraction keeps
   future dedicated-server/RDS/CloudSQL provisioning possible without doing it
   now.
5. **Service boundaries with a pragmatic merge.** 13 deployables instead of 26
   reduces operational cost while keeping domain crates and their routers
   intact; gateway paths are unchanged for API compatibility.
6. **Entitlement engine.** Module/feature gating is centralized, cached for 5 s,
   segment-exact (no prefix bleed), dependency-aware and fail-closed.
7. **Transactional outbox** for domain events; idempotency keys for retryable
   operations; row locks around balance-affecting decisions.

## Gaps and risks (ranked)

| # | Finding | Impact | Recommendation |
|---|---|---|---|
| A1 | No RLS; isolation is application predicates + database-per-tenant | A single missed `WHERE tenant_id` in the legacy shared-DB mode leaks data | Adopt RLS on tenant tables as defense-in-depth (phased), keep per-tenant DBs the default |
| A2 | Platform registry rows are seeded into tenant databases by the shared migration history | Conceptual blur of platform/tenant data; harder audits | Accept as migration-history limit; consider a platform-only migration subset for fresh tenant DBs |
| A3 | `org` schema hosts 8+ domains; `perf` hosts engagement/skills; `payroll` hosts benefits | Ownership hard to trace | Document schema→module map (exists in DATABASE_REVIEW) and avoid adding new domains to `org` |
| A4 | Self-HTTP calls remain in 9 modules (`EMPLOYEE_URL`) | Latency, failure coupling | Replace with the employee library's direct queries where the module is co-deployed |
| A5 | 5 school services are outside the OpenAPI generator and mostly untested | Contract drift, regressions | Generate their specs via `scripts/api_inventory.py`; add API tests |
| A6 | Workflow engine is JSON-defined with no parallel approvals/SLA timers/retries | Below the enterprise automation target | Extend the existing `org.workflow_*` tables and engine rather than adding a new engine |
| A7 | Notification delivery is in-app only | No email/SMS/push | Provider abstraction is the next step; do not fake delivery |
| A8 | Legacy `ALLOW_LEGACY_TENANT_ROUTING` path is what local dev exercises | Dev ≠ prod isolation | Make local dev provision a tenant DB by default (or document the gap loudly) |
| A9 | Gateway rate limiting keys on peer IP (behind a load balancer all clients share it) | Availability/abuse | Make the client-IP source configurable for trusted proxies |
| A10 | Access tokens cannot be revoked before expiry (≤15 min) | Small residual | Accepted; shorten TTL or add a denylist if required |

## Architecture verdict

The foundation is sound and deliberately multi-tenant: no reorganization is
needed. The highest-value architectural work is defense-in-depth (RLS,
cross-tenant guards), consolidating schema ownership documentation, bringing
the school services into the tested/generated contract pipeline, and extending
the existing workflow/notification engines rather than adding new subsystems.
