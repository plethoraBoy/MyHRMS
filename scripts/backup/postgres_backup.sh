#!/usr/bin/env bash
#
# MyHRMS PostgreSQL backup — globals (roles) + one custom-format dump per
# database on the server. In the default topology the platform/registry DB
# and every tenant database live on ONE PostgreSQL instance, so a per-database
# dump loop covers platform + all tenants.
#
# Connection via standard PG* variables (PGHOST/PGPORT/PGUSER/PGPASSWORD).
# Example:
#   PGHOST=postgres PGUSER=hrms PGPASSWORD=... ./postgres_backup.sh
#
# Output: $BACKUP_DIR/<UTC timestamp>/  containing
#   globals.sql, <db>.dump (pg_dump -Fc), manifest.txt, SHA256SUMS
#
# Retention: timestamp directories older than KEEP_DAYS (default 14) are
# removed. Off-site copy is intentionally a separate step (rclone/S3/...),
# see docs/BACKUP_RECOVERY.md.
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/var/backups/myhrms}"
KEEP_DAYS="${KEEP_DAYS:-14}"
TS="$(date -u +%Y%m%dT%H%M%SZ)"
DEST="$BACKUP_DIR/$TS"

: "${PGHOST:?Set PGHOST (and PGUSER/PGPASSWORD/PGPORT) or run via the compose backup service}"
export PGHOST PGPORT="${PGPORT:-5432}" PGUSER="${PGUSER:-postgres}" PGPASSWORD

mkdir -p "$DEST"
echo "[backup] destination: $DEST"

# 1) Cluster globals: roles, tablespaces, role grants.
pg_dumpall --globals-only --file="$DEST/globals.sql"
echo "[backup] globals written"

# 2) One compressed custom-format dump per connectable user database.
mapfile -t DATABASES < <(
  psql -d postgres -Atc \
    "SELECT datname FROM pg_database
     WHERE datallowconn AND datname NOT IN ('template0','template1')
     ORDER BY datname;"
)

if [[ ${#DATABASES[@]} -eq 0 ]]; then
  echo "[backup] ERROR: no databases returned" >&2
  exit 1
fi

: > "$DEST/manifest.txt"
for db in "${DATABASES[@]}"; do
  # Custom format already compressed; -Fc is required by the verify script.
  pg_dump -d "$db" -Fc --no-owner --file="$DEST/$db.dump"
  size="$(stat -c %s "$DEST/$db.dump" 2>/dev/null || stat -f %z "$DEST/$db.dump")"
  printf '%s\t%s bytes\n' "$db" "$size" | tee -a "$DEST/manifest.txt"
done

# 3) Checksums so corruption/tampering is detectable before a restore.
( cd "$DEST" && sha256sum globals.sql *.dump manifest.txt > SHA256SUMS )

# 4) Retention by directory mtime (timestamped names sort chronologically too).
find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '20*' -mtime "+$KEEP_DAYS" \
  -print -exec rm -rf {} \;

echo "[backup] OK: ${#DATABASES[@]} database(s) + globals in $DEST"
