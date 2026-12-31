# Backup and Recovery

Operational runbook for MyHRMS PostgreSQL data. This covers the default
topology: one PostgreSQL 17 instance hosting the platform/registry database
and every tenant database (logical databases + roles). Deployments using
physical per-tenant database servers run the same procedure **against each
server** with that server's `PG*` variables.

> Status: the backup and restore-verification scripts
> ([`postgres_backup.sh`](../scripts/backup/postgres_backup.sh),
> [`postgres_restore_verify.sh`](../scripts/backup/postgres_restore_verify.sh))
> are the supported mechanism, and the `backup-restore` CI job runs a real
> dump → restore cycle on every push.
> Scheduling, off-site replication and periodic restore drills are operator
> responsibilities in this repository — there is no in-app backup dashboard
> yet (tracked in `docs/SECURITY_HARDENING_STATUS.md`).

## What gets backed up

`scripts/backup/postgres_backup.sh` produces, under
`$BACKUP_DIR/<UTC-timestamp>/`:

| File | Contents |
|------|----------|
| `globals.sql` | Cluster roles, tablespaces and role grants (`pg_dumpall --globals-only`) |
| `<database>.dump` | One `pg_dump -Fc` custom-format backup per connectable database (platform + every tenant) |
| `manifest.txt` | Database names and dump sizes |
| `SHA256SUMS` | Checksums for every artifact |

The custom format is compressed and supports selective/parallel restore.

## Taking a backup

The scripts use the standard PostgreSQL environment variables
(`PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`). Prefer a dedicated backup role
with `pg_read_all_data` rather than the superuser where possible.

```bash
PGHOST=postgres PGPORT=5432 PGUSER=postgres PGPASSWORD="$POSTGRES_PASSWORD" \
BACKUP_DIR=/var/backups/myhrms KEEP_DAYS=14 \
  ./scripts/backup/postgres_backup.sh
```

A backup is **not** considered successful because the script exited 0: the
checksums and a restore verification (below) are the acceptance gate.

### Scheduling (host cron example)

```cron
17 2 * * *  cd /opt/myhrms && PGHOST=postgres PGUSER=postgres \
  PGPASSWORD="$(cat /run/secrets/postgres_password)" \
  BACKUP_DIR=/var/backups/myhrms /opt/myhrms/scripts/backup/postgres_backup.sh \
  >> /var/log/myhrms-backup.log 2>&1
```

Run the restore-verification script after each backup (or at least daily):

```cron
47 3 * * *  PGHOST=postgres PGUSER=postgres PGPASSWORD="$(cat /run/secrets/postgres_password)" \
  /opt/myhrms/scripts/backup/postgres_restore_verify.sh \
  >> /var/log/myhrms-restore-verify.log 2>&1
```

## Restore verification

`postgres_restore_verify.sh <backup-dir>`:

1. Verifies `SHA256SUMS`.
2. Restores every `<db>.dump` into a **throwaway** `verify_*` database on the
   same instance (`--no-owner`), counts restored user tables, then drops the
   scratch database. Production databases are never modified.
3. Exits non-zero if any dump fails or restores empty.

A green verification is the evidence that the backup is restorable. Record
the output (and who ran it) in the operations/audit log.

## Off-site copy and encryption

Backups contain sensitive HR, payroll and identity data. Copy them off the
database host and encrypt them:

```bash
# Encrypt the timestamped backup directory (GPG example, operator-managed key)
tar -C "$BACKUP_DIR" -cf - "$TS" \
  | gpg --encrypt --recipient backups@example.com \
  > "myhrms-$TS.tar.gpg"

# Copy to object storage with object locking / versioning (example: rclone)
rclone copy "myhrms-$TS.tar.gpg" remote:myhrms-backups/
```

Recommended: enable bucket/object versioning + WORM/object lock, restrict the
backup credentials to write-only, and replicate to a second region. Retain
daily backups for at least 14 days locally and a longer (e.g. monthly/yearly)
cycle off-site according to your retention policy.

## Restoring

### Whole instance / disaster recovery

1. Provision a clean PostgreSQL 17 instance.
2. Restore globals first (creates roles; resolve any role-name conflicts):
   ```bash
   psql -d postgres -f globals.sql
   ```
3. Restore each database from its custom dump:
   ```bash
   createdb <database>
   pg_restore --dbname=<database> --no-owner --clean --if-exists <database>.dump
   ```
4. Re-run `postgres_restore_verify.sh` against the restored instance.
5. Point services at the restored instance (`DATABASE_URL` / `PG*`), run
   migrations forward if the backup predates deployed migrations
   (`sqlx migrate run` via the normal deploy path), and verify health.

### Single tenant database

In the shared-instance topology each tenant is a logical database. Restore
only that tenant's dump into a new database, validate, then repoint/rename
through the provisioning tooling — do not overwrite the live tenant database
in place without a safety copy. Physical per-tenant servers are restored as a
whole from that server's backup.

## RPO / RTO guidance

- The daily cron above gives an **RPO of up to 24 h**. For a tighter RPO,
  schedule backups more frequently and enable WAL archiving / PITR
  (`archive_mode=on`, `archive_command` to durable storage); PITR setup is
  infrastructure-specific and is not automated by these scripts.
- **RTO** depends on dump size and restore hardware; measure it during
  periodic restore drills (at least quarterly) and record the result.

## Operational notes

- Never commit backup artifacts, dumps, or credentials into the repository.
- Restore operations are privileged and should be performed by named
  operators; log the backup id, target environment, operator and outcome in
  `shared.audit_logs` / the incident record.
- Document the off-site storage location, encryption-key custody and the
  current retention schedule in your deployment runbook.
