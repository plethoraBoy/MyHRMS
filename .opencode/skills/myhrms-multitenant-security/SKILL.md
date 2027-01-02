---
name: myhrms-multitenant-security
description: Review and test MyHRMS multi-tenant security across JWT claims, Rust services, PostgreSQL RLS, and storage isolation. Use for tenant isolation, BOLA/IDOR, and RLS verification tasks.
---

# MyHRMS Multi-Tenant Security

## Non-negotiables
- Tenant identity comes from signed token only; never trust client-supplied tenant id.
- Backend enforces authorization/permissions/tenant isolation; frontend is not authoritative.
- Every tenant-owned row carries `tenant_id`; queries filter on token claim.
- Schema changes via new versioned migrations in `backend/migrations`; keep platform and tenant schemas in sync.

## Review checklist
1. Identify trust boundary: gateway/auth extractor -> service handler -> DB query/storage key.
2. Confirm tenant context is derived from verified JWT claims; reject missing/empty tenant context.
3. For each resource endpoint, verify object ownership and tenant/org scope on read/write/delete/list.
4. Check SQLx queries for explicit tenant filters and safe parameterization.
5. Check RLS policies/FORCE RLS assumptions; do not claim production RLS verification from local disposable DB.
6. Use non-superuser `NOBYPASSRLS` roles for RLS integration tests.
7. Verify cache/event/storage isolation uses tenant-scoped keys/namespaces.
8. Add negative tests (cross-tenant read/write/delete, missing tenant context) before claiming fixed.

## Evidence format
Mark findings as Confirmed/Candidate. Include route/handler, file:line, exploit preconditions, impact, and regression test.
