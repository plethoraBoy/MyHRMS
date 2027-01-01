#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
if [ -f .env.e2e ]; then set -a; source .env.e2e; set +a; fi
GATEWAY_URL="${E2E_GATEWAY_URL:-http://localhost:8080}"
OUT="docs/verification/route_sweep.md"
mkdir -p docs/verification

echo "# Route sweep" > "$OUT"
echo "" >> "$OUT"
echo "| target | url | status |" >> "$OUT"
echo "|---|---|---:|" >> "$OUT"

check() {
  local name="$1" url="$2"
  local code
  code=$(curl -s -o /tmp/route_sweep_body.$$ -w "%{http_code}" "$url" || true)
  echo "| $name | $url | $code |" >> "$OUT"
}

# Gateway + service health
check gateway-healthz "$GATEWAY_URL/healthz"
check gateway-ready "$GATEWAY_URL/health/ready"

for svc in auth:8081 organization:8082 people-workforce:8083 communications:8085 finance-payroll:8087 talent-hiring:8088 work-management:8094 school-core:8095 school-student:8096 school-health:8097 school-pharmacy:8098 school-reporting:8099; do
  name="${svc%%:*}"; port="${svc##*:}"
  check "$name-healthz" "http://localhost:$port/healthz"
done

# Login (if creds present)
if [ -n "${E2E_TENANT_SLUG:-}" ] && [ -n "${E2E_ADMIN_EMAIL:-}" ] && [ -n "${E2E_ADMIN_PASSWORD:-}" ]; then
  LOGIN_CODE=$(curl -s -o /tmp/login.$$ -w "%{http_code}" -H 'Content-Type: application/json' \
    -d "{\"tenant_slug\":\"$E2E_TENANT_SLUG\",\"email\":\"$E2E_ADMIN_EMAIL\",\"password\":\"$E2E_ADMIN_PASSWORD\"}" \
    "$GATEWAY_URL/api/v1/auth/login" || true)
  echo "| login | $GATEWAY_URL/api/v1/auth/login | $LOGIN_CODE |" >> "$OUT"
  TOKEN=$(python -c "import json; print(json.load(open('/tmp/login.$$'))['data']['access_token'])" 2>/dev/null || true)
  if [ -n "$TOKEN" ]; then
    auth_check() { local name="$1" url="$2"; local code; code=$(curl -s -o /tmp/rs.$$ -w "%{http_code}" -H "Authorization: Bearer $TOKEN" "$url" || true); echo "| $name | $url | $code |" >> "$OUT"; }
    auth_check auth-me "$GATEWAY_URL/api/v1/auth/me"
    auth_check org-companies "$GATEWAY_URL/api/v1/organization/companies?page=1&per_page=10"
    auth_check employees "$GATEWAY_URL/api/v1/employees?page=1&per_page=10"
    auth_check leave-types "$GATEWAY_URL/api/v1/leave/types?page=1&per_page=10"
    auth_check notifications "$GATEWAY_URL/api/v1/notifications?page=1&per_page=10"
  fi
fi

echo "WROTE $OUT"
