#!/usr/bin/env bash
#
# Restore verification for MyHRMS backups.
#
# A backup is not "good" because pg_dump exited 0. This script restores every
# per-database custom dump from a backup directory into THROWAWAY databases
# on the same server (names prefixed verify_<timestamp>_), runs a cheap
# integrity query, and drops them. The original databases are never touched.
#
# Usage:
#   PGHOST=... PGUSER=postgres PGPASSWORD=... \
#     ./postgres_restore_verify.sh /var/backups/myhrms/20260101T020000Z
#
# If no directory is given, the newest timestamp directory under BACKUP_DIR
# is used. Exits non-zero on the first failed restore.
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/var/backups/myhrms}"
TS="$(date -u +%Y%m%dT%H%M%SZ)"

if [[ $# -ge 1 ]]; then
  SRC="$1"
else
  SRC="$(find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '20*' \
          | sort | tail -n1)"
fi

[[ -n "${SRC:-}" && -d "$SRC" ]] || { echo "[verify] no backup directory found" >&2; exit 2; }
: "${PGHOST:?Set PGHOST/PGUSER/PGPASSWORD}"
export PGHOST PGPORT="${PGPORT:-5432}" PGUSER="${PGUSER:-postgres}" PGPASSWORD

echo "[verify] source: $SRC"

# 1) Checksum verification first.
if [[ -f "$SRC/SHA256SUMS" ]]; then
  ( cd "$SRC" && sha256sum -c SHA256SUMS >/dev/null )
  echo "[verify] checksums OK"
else
  echo "[verify] WARNING: no SHA256SUMS file" >&2
fi

shopt -s nullglob
dumps=("$SRC"/*.dump)
[[ ${#dumps[@]} -gt 0 ]] || { echo "[verify] no .dump files in $SRC" >&2; exit 2; }

failures=0
for dump in "${dumps[@]}"; do
  base="$(basename "$dump" .dump)"
  # Keep the scratch name within Postgres' 63-char identifier limit.
  verify_db="verify_${TS: -8}_${base}"
  verify_db="${verify_db:0:63}"

  echo "[verify] $base -> $verify_db"
  psql -d postgres -v ON_ERROR_STOP=1 -q -c "CREATE DATABASE \"$verify_db\";"
  # --no-owner: the restore role may differ from the original owner.
  if pg_restore --dbname="$verify_db" --no-owner --exit-on-error "$dump"; then
    # Cheap integrity signal: the public/org schemas exist and the database
    # accepts a transactional query. Table-count > 0 catches empty dumps.
    # The default `postgres` maintenance DB is legitimately empty on a fresh
    # cluster, so don't fail on it; still require content for real DBs.
    table_count="$(psql -d "$verify_db" -Atc \
      "SELECT count(*) FROM information_schema.tables
       WHERE table_schema NOT IN ('pg_catalog','information_schema');")"
    if [[ "${table_count:-0}" -gt 0 ]]; then
      echo "[verify]   restored $table_count user table(s)"
    elif [[ "$base" == "postgres" ]]; then
      echo "[verify]   restored 0 user table(s) (empty postgres maintenance DB OK)"
    else
      echo "[verify]   FAILED: restored database has no user tables" >&2
      failures=$((failures + 1))
    fi
  else
    echo "[verify]   FAILED: pg_restore returned an error" >&2
    failures=$((failures + 1))
  fi
  psql -d postgres -q -c "DROP DATABASE IF EXISTS \"$verify_db\";" || true
done

if [[ "$failures" -gt 0 ]]; then
  echo "[verify] $failures database(s) failed restore verification" >&2
  exit 1
fi
echo "[verify] OK: all ${#dumps[@]} dump(s) restored and checked"
