# Security audit (consolidation delta)

- Tenant isolation unchanged: JWT-derived tenant context, per-tenant pools,
  server-side registry resolution, fail-closed entitlement checks. Two latent
  bugs fixed during this work:
  1. Tenant pool revalidation discarded fresh pools (`or_insert`), so registry
     changes (suspension, repointing) never took effect — now replaced.
  2. `connect` route had no entitlement mapping (fail-closed 403 for tenants) —
     mapping added; support-grant scopes for `connect` added.
- platform.* permissions are no longer listed to tenant callers
  (`access_permissions` filters by platform tenant), matching the existing
  super_admin-role hiding.
- Decommission purge on the shared server now drops the tenant database and
  never marks the shared server row decommissioned/suspended.
- No credentials in code/config changes; secrets remain in .env only.
