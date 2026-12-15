# Changelog (consolidation)

- Merged 13 domain deployables into 5 binaries: people-workforce (employee,
  leave, attendance, onboarding + extracted workforce/locations),
  talent-hiring (recruitment, performance, learning), finance-payroll
  (payroll, expense), work-management (projects, servicedesk + extracted
  assets/documents), communications (notification, connect).
- Domain libraries gained `api::domain_router()` (health-free) for composition;
  standalone `api::router()` unchanged for tests.
- Gateway upstream map updated; public paths unchanged. Compose: 8 app
  services. Old binaries' main.rs/Dockerfiles removed; libraries remain as
  internal modules of the merged crates.
- Organization service: extracted tenant modules removed (routes now served
  by people-workforce/work-management); search + tenant-modules routes kept.
- Fixes landed alongside: tenant-pool revalidation replacement, connect
  entitlement mapping, shared_postgres provisioning default + shared-server
  endpoint reuse, decommission purge drops shared tenant databases,
  platform.* permission filtering for tenant callers, /auth/me session sync
  in the web shell, table filter resets, dedicated-server column removal.
