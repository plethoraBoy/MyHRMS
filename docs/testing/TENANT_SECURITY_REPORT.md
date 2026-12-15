# Tenant security report

- Platform vs tenant boundary: unchanged and re-verified live (platform admin
  login; tenant module routes require tenant JWTs; platform tenant bypass is
  by design for the operator workspace).
- `platform.*` permission listing restricted to the platform tenant
  (verified: platform admin sees 17 platform.* codes; tenant effective
  permissions contain none).
- Shared-server tenant isolation: after skyview consolidation, its endpoints
  served only from `skyview_hrms` on the shared server with the dedicated
  container deleted (employees + Connect 200).
- Pool revalidation fix verified by the same flow (registry repoint took
  effect without restarts).
- DB suite note: hrms-database `tenant_pools` integration tests require
  DATABASE_URL (sqlx::test); first run without it panics in test harness
  setup — environment issue, not a code failure. Re-run with DATABASE_URL
  from .env.
