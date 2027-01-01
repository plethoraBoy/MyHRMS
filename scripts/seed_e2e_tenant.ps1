param()
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

# Load .env (no secrets printed)
$vars = @{}
Get-Content (Join-Path $root ".env") | ForEach-Object {
  if ($_ -match '^([A-Z_0-9]+)=(.*)$') { $vars[$matches[1]] = $matches[2] }
}

$runId = $env:E2E_RUN_ID
if ([string]::IsNullOrWhiteSpace($runId)) {
  $stamp = Get-Date -Format "yyyyMMddHHmmss"
  $rand = -join ((48..57 + 97..102) | Get-Random -Count 6 | ForEach-Object {[char]$_})
  $runId = "e2e-$stamp-$rand"
}
$slug = ("e2e" + ($runId -replace '[^a-z0-9]',''))
if ($slug.Length -gt 24) { $slug = $slug.Substring(0,24) }
$email = "admin+$runId@e2e.local"
$chars = ((48..57) + (65..90) + (97..122) + @(33,35,37,43,45,61,95)) | ForEach-Object {[char]$_}
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$bytes = New-Object byte[] 64
$rng.GetBytes($bytes)
$password = (-join ($bytes | ForEach-Object { $chars[$_ % $chars.Length] })).Substring(0,32)

$pgUser = $vars.POSTGRES_USER
$pgPass = $vars.POSTGRES_PASSWORD
$pgPort = $vars.POSTGRES_PORT; if (-not $pgPort) { $pgPort = "5432" }
$pgDb = $vars.POSTGRES_DB; if (-not $pgDb) { $pgDb = "hrms" }

# Bootstrap into the stack DB so running services see the tenant.
$env:DATABASE_URL = "postgres://${pgUser}:${pgPass}@localhost:${pgPort}/${pgDb}"
$env:BOOTSTRAP_TENANT_NAME = "E2E $runId"
$env:BOOTSTRAP_TENANT_SLUG = $slug
$env:BOOTSTRAP_ADMIN_EMAIL = $email
$env:BOOTSTRAP_ADMIN_PASSWORD = $password
$env:JWT_SECRET = $vars.JWT_SECRET
$env:JWT_ISSUER = $vars.JWT_ISSUER
$env:INTERNAL_SERVICE_TOKEN = $vars.INTERNAL_SERVICE_TOKEN
$env:RUST_LOG = "warn"

Push-Location (Join-Path $root "backend")
cargo run -q -p hrms-auth -- bootstrap | Out-Null
Pop-Location

# Seed minimal org data needed by tenant workflow E2E (company/department).
$gateway = $env:E2E_GATEWAY_URL
if ([string]::IsNullOrWhiteSpace($gateway)) { $gateway = "http://localhost:8080" }
$companyName = "E2E Corp"
$departmentName = "Engineering"
$departmentCode = "ENG001"
try {
  $loginBody = @{ tenant_slug = $slug; email = $email; password = $password } | ConvertTo-Json
  $lr = Invoke-RestMethod -Method POST -Uri "$gateway/api/v1/auth/login" -ContentType 'application/json' -Body $loginBody -TimeoutSec 20
  $token = $lr.data.access_token
  $headers = @{ Authorization = "Bearer $token" }
  $companyBody = @{ name=$companyName; country_code="IN"; timezone="Asia/Kolkata"; default_locale="en"; default_currency="INR" } | ConvertTo-Json
  $cr = Invoke-RestMethod -Method POST -Uri "$gateway/api/v1/organization/companies" -Headers $headers -ContentType 'application/json' -Body $companyBody -TimeoutSec 20
  $companyId = $cr.data.id
  $deptBody = @{ company_id=$companyId; name=$departmentName; code=$departmentCode } | ConvertTo-Json
  Invoke-RestMethod -Method POST -Uri "$gateway/api/v1/organization/departments" -Headers $headers -ContentType 'application/json' -Body $deptBody -TimeoutSec 20 | Out-Null
  # Best-effort leave type seed (ignore if endpoint/schema differs)
  try {
    $leaveBody = @{ name="Annual leave"; code="ANNUAL"; days_per_year=12; carry_forward_days=0; is_paid=$true } | ConvertTo-Json
    Invoke-RestMethod -Method POST -Uri "$gateway/api/v1/leave/types" -Headers $headers -ContentType 'application/json' -Body $leaveBody -TimeoutSec 20 | Out-Null
  } catch { }
} catch {
  Write-Output "WARN: org seed failed: $($_.Exception.Message)"
}

$envFile = Join-Path $root ".env.e2e"
@(
  "E2E_RUN_ID=$runId"
  "E2E_TENANT_SLUG=$slug"
  "E2E_ADMIN_EMAIL=$email"
  "E2E_ADMIN_PASSWORD=$password"
  "E2E_COMPANY_NAME=$companyName"
  "E2E_DEPARTMENT_NAME=$departmentName"
  "E2E_BASE_URL=http://localhost:3000"
  "E2E_GATEWAY_URL=http://localhost:8080"
) | Set-Content -Path $envFile -Encoding UTF8

# Do not print the password.
Write-Output "E2E_RUN_ID=$runId"
Write-Output "E2E_TENANT_SLUG=$slug"
Write-Output "E2E_ADMIN_EMAIL=$email"
Write-Output "WROTE=.env.e2e"
