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
echo "| service | path | method | status | source | note |" >> "$OUT"
echo "|---|---|---|---:|---|---|" >> "$OUT"

record() {
  local svc="$1" path="$2" method="$3" status="$4" source="$5" note="$6"
  echo "| $svc | $path | $method | $status | $source | $note |" >> "$OUT"
}

check_url() {
  local svc="$1" name="$2" url="$3" source="$4"
  local code
  code=$(curl -s -o /tmp/route_sweep_body.$$ -w "%{http_code}" "$url" 2>/dev/null || true)
  if [ -z "$code" ]; then code="ERR"; fi
  record "$svc" "$name" "GET" "$code" "$source" ""
}

check_internal() {
  local svc="$1" port="$2" path="$3"
  local code
  code=$(docker compose exec -T "$svc" sh -c "curl -fsS -o /dev/null -w '%{http_code}' http://localhost:${port}${path} 2>/dev/null || wget -q -S -O /dev/null http://localhost:${port}${path} 2>&1 | awk '/HTTP\//{print \$2; exit}'" 2>/dev/null || true)
  code=$(echo "$code" | tr -d '\r' | tail -n1)
  if [ -z "$code" ]; then
    # fallback to docker health status
    local h
    h=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "myhrms-${svc}-1" 2>/dev/null || true)
    if [ -n "$h" ]; then
      record "$svc" "$path" "GET" "INTERNAL-HEALTH" "docker-inspect" "no http probe; health=$h"
    else
      record "$svc" "$path" "GET" "NO-HEALTH-ROUTE" "internal" "no probe available"
    fi
    return
  fi
  record "$svc" "$path" "GET" "$code" "internal" ""
}

# Gateway (published)
check_url gateway "/healthz" "$GATEWAY_URL/healthz" "gateway"
check_url gateway "/health/ready" "$GATEWAY_URL/health/ready" "gateway"

# Internal service health probes (all 16 services get a row)
check_internal postgres 5432 "/"
# postgres has no HTTP health; override with pg_isready
pg=$(docker compose exec -T postgres pg_isready -U "${POSTGRES_USER:-hrms}" -d "${POSTGRES_DB:-hrms}" >/dev/null 2>&1 && echo 200 || echo ERR)
# replace last line
sed -i '$d' "$OUT" 2>/dev/null || true
record "postgres" "pg_isready" "CMD" "$pg" "internal" "pg_isready"

redis_code=$(docker compose exec -T redis redis-cli ping 2>/dev/null | tr -d '\r' || true)
if [ "$redis_code" = "PONG" ]; then record "redis" "redis-cli ping" "CMD" "200" "internal" "PONG"; else record "redis" "redis-cli ping" "CMD" "ERR" "internal" "$redis_code"; fi

clamav_h=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "myhrms-clamav-1" 2>/dev/null || true)
record "clamav" "/ (pidof clamd healthcheck)" "HEALTH" "${clamav_h:-unknown}" "docker-inspect" "no http endpoint"

for svc_port in auth:8081 organization:8082 people-workforce:8083 communications:8085 finance-payroll:8087 talent-hiring:8088 work-management:8094 school-core:8095 school-student:8096 school-health:8097 school-pharmacy:8098 school-reporting:8099; do
  name="${svc_port%%:*}"; port="${svc_port##*:}"
  check_internal "$name" "$port" "/healthz"
done

# Gateway-routed API checks
if [ -n "${E2E_TENANT_SLUG:-}" ] && [ -n "${E2E_ADMIN_EMAIL:-}" ] && [ -n "${E2E_ADMIN_PASSWORD:-}" ]; then
  LOGIN_CODE=$(curl -s -o /tmp/login.$$ -w "%{http_code}" -H 'Content-Type: application/json' \
    -d "{\"tenant_slug\":\"$E2E_TENANT_SLUG\",\"email\":\"$E2E_ADMIN_EMAIL\",\"password\":\"$E2E_ADMIN_PASSWORD\"}" \
    "$GATEWAY_URL/api/v1/auth/login" 2>/dev/null || true)
  record "gateway->auth" "/api/v1/auth/login" "POST" "$LOGIN_CODE" "gateway" ""
  TOKEN=$(python -c "import json; print(json.load(open('/tmp/login.$$'))['data']['access_token'])" 2>/dev/null || true)
  if [ -n "$TOKEN" ]; then
    auth_check() { local svc="$1" name="$2" url="$3"; local code; code=$(curl -s -o /tmp/rs.$$ -w "%{http_code}" -H "Authorization: Bearer $TOKEN" "$url" 2>/dev/null || true); record "$svc" "$name" "GET" "$code" "gateway" ""; }
    auth_check "gateway->auth" "/api/v1/auth/me" "$GATEWAY_URL/api/v1/auth/me"
    auth_check "gateway->organization" "/api/v1/organization/companies?page=1&per_page=10" "$GATEWAY_URL/api/v1/organization/companies?page=1&per_page=10"
    auth_check "gateway->people-workforce" "/api/v1/employees?page=1&per_page=10" "$GATEWAY_URL/api/v1/employees?page=1&per_page=10"
    auth_check "gateway->people-workforce" "/api/v1/leave/types?page=1&per_page=10" "$GATEWAY_URL/api/v1/leave/types?page=1&per_page=10"
    auth_check "gateway->communications" "/api/v1/notifications?page=1&per_page=10" "$GATEWAY_URL/api/v1/notifications?page=1&per_page=10"
  fi
fi

echo "WROTE $OUT"
