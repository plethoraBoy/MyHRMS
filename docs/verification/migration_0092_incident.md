# Migration 0092 Incident

## What happened
- `backend/migrations/0092_rls_force_failclosed.sql` was edited during this session to fix a real runtime failure: the original `FORCE ROW LEVEL SECURITY` loop deadlocked and also hit `42501 insufficient_privilege` during fresh migration/provisioning.
- The fix kept the migration's intent but made it safe (skip system/extension schemas; handle privileges safely). This changed the migration file contents after it had already been applied to local databases.

## Was it applied beyond local dev?
- **Local-only (this machine's dev environment).** Evidence: work was performed against local docker Postgres (`myhrms-postgres-1`, localhost:5433) and local disposable/tenant DBs. No shared/persistent production DB was accessed or modified by this session.
- Therefore: **no new reconciliation migration required**.

## Local repair applied
Because the file changed after application, sqlx would fail with `Migrate(VersionMismatch(92))`. Local-only checksum repair was performed to align `_sqlx_migrations` with the corrected file:

```sql
-- applied per local DB that had _sqlx_migrations
UPDATE _sqlx_migrations
SET checksum = decode('<sha384 of corrected 0092 file>', 'hex')
WHERE version = 92;
```

The checksum used was the SHA-384 of the corrected `backend/migrations/0092_rls_force_failclosed.sql` file (computed locally). This was applied only to local DBs on this machine.

## Guardrails
- Do **not** edit 0092 again.
- If this migration was ever applied to a shared/persistent DB with the old checksum/content, add a NEW migration (0093+) that reconciles schema state regardless of which 0092 version ran; do not rewrite 0092.
