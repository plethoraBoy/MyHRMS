#!/bin/sh
# CI harness for backup/restore verification. Runs on the runner (the
# workflow installs the PostgreSQL client tools via apt) against the
# workflow's Postgres service reachable on 127.0.0.1:5432.
#
# It seeds two databases, runs the real backup script, then restores every
# dump into throwaway databases via the verify script. Exits non-zero on any
# failure, which fails the `backup-restore` CI job.
set -eu

: "${PGHOST:?}"
: "${PGUSER:?}"
: "${PGPASSWORD:?}"
export PGHOST PGPORT="${PGPORT:-5432}" PGUSER PGPASSWORD

echo "[ci-backup] seeding databases"
psql -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE tenant1;" 2>/dev/null || true
psql -d hrms -v ON_ERROR_STOP=1 -c \
  "CREATE TABLE IF NOT EXISTS ci_employees (id int primary key, name text);
   INSERT INTO ci_employees VALUES (1, 'Ada') ON CONFLICT (id) DO NOTHING;"
psql -d tenant1 -v ON_ERROR_STOP=1 -c \
  "CREATE TABLE IF NOT EXISTS ci_employees (id int primary key, name text);
   INSERT INTO ci_employees VALUES (1, 'Grace') ON CONFLICT (id) DO NOTHING;"

echo "[ci-backup] running backup"
bash scripts/backup/postgres_backup.sh

echo "[ci-backup] running restore verification"
bash scripts/backup/postgres_restore_verify.sh

echo "[ci-backup] OK"
