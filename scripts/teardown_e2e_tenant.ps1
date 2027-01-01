param()
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
if (-not (Test-Path ".env.e2e")) { Write-Output "no .env.e2e"; exit 0 }
$vars = @{}
Get-Content ".env.e2e" | ForEach-Object { if ($_ -match '^([A-Z_0-9]+)=(.*)$') { $vars[$matches[1]] = $matches[2] } }
$slug = $vars.E2E_TENANT_SLUG
$runId = $vars.E2E_RUN_ID
if ([string]::IsNullOrWhiteSpace($slug)) { Write-Output "missing slug"; exit 0 }

# Load DB creds (no print)
$envVars = @{}
Get-Content ".env" | ForEach-Object { if ($_ -match '^([A-Z_0-9]+)=(.*)$') { $envVars[$matches[1]] = $matches[2] } }
$pgUser=$envVars.POSTGRES_USER; $pgPort=$envVars.POSTGRES_PORT; $pgDb=$envVars.POSTGRES_DB
if (-not $pgPort) { $pgPort='5432' }; if (-not $pgDb) { $pgDb='hrms' }

# Only delete disposable e2e tenant rows by slug/name pattern.
docker exec myhrms-postgres-1 psql -U $pgUser -d $pgDb -c "DELETE FROM org.tenants WHERE slug = '$slug' AND slug LIKE 'e2e%';" | Out-Null
Write-Output "TEARDOWN_OK slug=$slug run=$runId"
