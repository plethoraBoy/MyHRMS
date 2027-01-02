---
name: myhrms-api-platform-audit
description: Audit MyHRMS API/gateway contracts across Rust services and Next.js consumers. Use when mapping routes, checking auth/tenant scope, OpenAPI drift, DTO compatibility, or frontend API usage.
---

# MyHRMS API Platform Audit

## Use when
- Mapping gateway/routes/handlers across `backend/services/*`.
- Verifying auth metadata, tenant scope, pagination, errors, and backward compatibility.
- Checking OpenAPI/contract drift and frontend consumers in `apps/web` / `packages/api-client`.

## Ground rules (from AGENTS.md)
- Backend is source of truth for authorization, permissions, tenant isolation.
- Tenant identity comes from signed token, never client-supplied tenant id.
- Preserve existing API contracts; regenerate OpenAPI artefacts with `python scripts/api_inventory.py --write` only when routers change.
- Do not hand-edit generated contracts to silence drift.

## Audit checklist
1. Inventory route: method, path, service, handler, extractor/guards, request/response DTO.
2. Confirm authn/authz and tenant filter (`tenant_id` from token context) on every tenant-owned resource.
3. Check ID/ownership binding (BOLA/IDOR): resource id must be scoped to tenant/org/authorized subject.
4. Check error contract (401/403/404/409/422/500) and no internal leakage.
5. Check pagination/limits/timeouts/body-size/cancellation where relevant.
6. Verify gateway mapping and frontend call sites; note breaking-change risk.
7. For contract changes run: `python scripts/api_inventory.py` (and `--write` only for intended router changes).

## Evidence format
Report file:line, route, confirmed issue vs candidate, reproduction/test gap, safe fix owner.
