# Tenant isolation audit

- Tenant identity: signed JWT claims only (`tid`); gateway strips
  client-supplied tenant hints; services resolve DB via
  `shared.tenant_databases` registry server-side.
- One PostgreSQL server, logical DB per tenant, dedicated role per tenant
  (least-privilege, NOSUPERUSER). Platform DB (`admin_hrms`) holds no tenant
  business data.
- Cross-tenant checks: middleware fails closed on missing mapping/suspended
  tenant; pool revalidation every 5s picks up suspension/repointing.
- Verified live after consolidation: skyview tenant operations served from
  the shared server only (old dedicated container deleted; employees +
  Connect endpoints 200), platform tenant unaffected.
- Not re-run in this pass: full cross-tenant negative suite (see
  docs/testing/TENANT_SECURITY_REPORT.md).
