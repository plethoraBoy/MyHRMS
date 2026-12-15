# Database ownership

Unchanged by consolidation (deployable-level merge only):

- One PostgreSQL server. `admin_hrms` = platform control-plane DB (tenant
  registry, subscriptions, platform admin users; no tenant business content).
- One logical database per tenant on the same server (`<slug>_hrms`), created
  by shared provisioning (`shared_postgres` provider) with a dedicated
  least-privilege role per tenant.
- Every service binary applies the same versioned migration set
  (`backend/migrations`) to the DB it connects to; domain tables remain in
  their existing schemas (see DOMAIN_OWNERSHIP.md). No migration was added or
  altered for consolidation; no tables moved.
- Rollback: redeploy previous images; schema is untouched by this change.
