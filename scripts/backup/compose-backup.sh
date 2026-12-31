#!/bin/sh
# Compose helper for the ops backup service.
# Usage (from repo root):
#   docker compose run --rm backup backup
#   docker compose run --rm backup verify [backup-dir]
set -eu
apk add --no-cache bash >/dev/null
case "${1:-}" in
  backup) exec bash /opt/backup/postgres_backup.sh ;;
  verify) shift; exec bash /opt/backup/postgres_restore_verify.sh "$@" ;;
  *) echo "Usage: backup|verify [backup-dir]" >&2; exit 2 ;;
esac
