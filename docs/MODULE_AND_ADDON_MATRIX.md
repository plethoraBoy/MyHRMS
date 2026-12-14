# Module and add-on matrix

2026-12-15. The generated catalogue (`ADDON_CATALOGUE.md`, 26 modules) and
dependency graph (`MODULE_DEPENDENCY_MATRIX.md`) are the data source of
truth, regenerated from `shared.product_modules`. This file records the
commercial model around them.

## Entitlement model (server-side, all enforced in `tenant_db_middleware`)

1. **Plan entitlements** — `shared.plan_modules` per subscription plan.
2. **Tenant assignments** — `shared.tenant_module_assignments` (explicit
   enable/disable per tenant; overrides plan inclusion, never global state).
3. **Global state** — `product_modules.enabled` + lifecycle must be
   published/active/deployed or nobody is entitled.
4. **Dependencies** — evaluated recursively (depth-capped, cycle-safe);
   a module whose dependency is not entitled is not entitled.
5. **Trials** — inside the trial window the plan's modules apply;
   lifecycle worker expires trials and renews/cancels subscriptions.
6. **Feature flags** — `shared.module_features` + tenant features gate
   sub-features (`feature_for_path`) on top of module entitlement.
7. **Quotas** — plan `limits` JSON (e.g. `max_employees`) enforced at the
   mutation site; seat cap is atomic (advisory lock + conditional INSERT).
   Storage/API/workflow metering is recorded in usage tables and enforced
   where implemented (see `FEATURE_MATRIX.md`).

## Lifecycle

Draft → published/active (platform studio) → assigned to tenants (plan or
explicit) → tenant requests via module-requests (marketplace page under
Settings → Modules & Add-ons) → platform approves → entitlement effective
after the tenant-pool cache TTL (≤5s). Disabling a module blocks its APIs
with 403 and hides its navigation, but **never deletes tenant data**;
re-enabling restores access to the preserved rows.

## Adding a module (pattern, see projects 2026-12-15)

1. Migration: `shared.product_modules` row (lifecycle `active`) +
   `tenant_module_assignments` seed for known tenants + permission seeds.
2. `module_for_path` segment mapping in `hrms-database`.
3. Service or host module in an existing service; gateway prefix route.
4. Frontend nav item gated by the module's view permission;
   `tenantOnly` for tenant modules, `platformOnly` for control-plane pages.
5. `python scripts/api_inventory.py --write` (contract) and a DB-backed
   API test in the owning service's `tests/`.
