#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
# Load .env (no secrets printed)
if [ -f .env ]; then
  while IFS='=' read -r k v; do
    [[ "$k" =~ ^[A-Z_0-9]+$ ]] && export "$k=$v"
  done < .env
fi
RUN_ID="${E2E_RUN_ID:-e2e-$(date +%Y%m%d%H%M%S)-$(openssl rand -hex 3)}"
SLUG="e2e$(echo "$RUN_ID" | tr -cd 'a-z0-9' | cut -c1-20)"
EMAIL="admin+${RUN_ID}@e2e.local"
PASSWORD="$(openssl rand -base64 48 | tr -dc 'A-Za-z0-9!#%+=_-' | head -c 32)"
PG_PORT="${POSTGRES_PORT:-5432}"
PG_DB="${POSTGRES_DB:-hrms}"
export DATABASE_URL="postgres://${POSTGRES_USER}:${POSTGRES_PASSWORD}@localhost:${PG_PORT}/${PG_DB}"
export BOOTSTRAP_TENANT_NAME="E2E $RUN_ID"
export BOOTSTRAP_TENANT_SLUG="$SLUG"
export BOOTSTRAP_ADMIN_EMAIL="$EMAIL"
export BOOTSTRAP_ADMIN_PASSWORD="$PASSWORD"
export RUST_LOG=warn
(cd backend && cargo run -q -p hrms-auth -- bootstrap >/dev/null)
cat > .env.e2e <<EOF
E2E_RUN_ID=$RUN_ID
E2E_TENANT_SLUG=$SLUG
E2E_ADMIN_EMAIL=$EMAIL
E2E_ADMIN_PASSWORD=$PASSWORD
E2E_BASE_URL=http://localhost:3000
E2E_GATEWAY_URL=http://localhost:8080
EOF
echo "E2E_RUN_ID=$RUN_ID"
echo "E2E_TENANT_SLUG=$SLUG"
echo "E2E_ADMIN_EMAIL=$EMAIL"
echo "WROTE=.env.e2e"
