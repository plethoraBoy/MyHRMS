# Migration guidelines

Migrations live in `backend/migrations/` as ordered SQL files (`0001_…` to the
latest) and are applied by `sqlx::migrate!` at service startup. The same history
runs against the platform database and every tenant database.

## Rules

1. **Forward only.** An applied migration is immutable. Never edit, rename or
   delete it: SQLx stores a checksum and refuses to start when it changes.
2. **Add a new file.** Next number, descriptive snake_case name:
   `0028_payroll_bonus.sql`.
3. **One concern per migration.** Schema and its seed data can share a file;
   unrelated changes should not.
4. **Idempotent where it helps provisioning.** `CREATE TABLE IF NOT EXISTS`,
   `CREATE INDEX IF NOT EXISTS`, `ON CONFLICT DO NOTHING` for seeds, so a
   re-provision can recover safely.
5. **Both databases see it.** A platform-only table goes in `shared.*` and a
   tenant-only table in its domain schema; never put tenant HR rows in a
   platform-owned table or vice versa.
6. **No destructive changes without a plan.** Dropping or renaming a column
   requires a compatibility plan (expand → migrate → contract), not a single
   destructive migration.
7. **Money stays `NUMERIC`.** Never alter a monetary column to a float type.
8. **Test the history.** `cargo test --workspace` with `DATABASE_URL` set applies
   every migration to a fresh database; a broken migration fails the suite.

## Checksum drift

If SQLx reports a checksum mismatch (`VersionMismatch`):

- Do **not** rewrite the migration to make it match.
- Compare the deployed schema with the file; determine whether the change was
  applied manually or the file edited after deployment.
- Reconcile with an explicit recovery: restore the original file content from
  version control, or add a corrective migration, then record what happened.

## Platform vs tenant ownership

The ownership map for the current history lives in
[DATABASE_STANDARDS.md](DATABASE_STANDARDS.md). When adding a table, state in the
migration comment which database class owns it:

```sql
-- platform: tenant registry metadata
CREATE TABLE IF NOT EXISTS shared.example (...);
```

```sql
-- tenant: per-organization business data
CREATE TABLE IF NOT EXISTS leave.example (...);
```
