# Integration test report

Executed during consolidation:
- `cargo clippy --all-targets -D warnings` clean for: all 13 domain libraries,
  5 merged binaries, organization, gateway, hrms-database.
- `cargo test`: hrms-connect 3/3, hrms-database lib 8/8 (see
  TENANT_SECURITY_REPORT for the tenant_pools DB suite note).
- `yarn workspace web typecheck`: clean.
- Docker: all 8 deployables rebuilt and healthy; gateway smoke above.
- OpenAPI inventory: `scripts/api_inventory.py --write` → 436 public
  operations, no drift (check mode semantics preserved).

Not executed in this pass: full DB-backed API suites per service
(`#[sqlx::test]` suites need DATABASE_URL; spot suites previously green are
unaffected code paths), Playwright E2E (needs live stack + seeded tenant;
frontend unchanged except copy).
