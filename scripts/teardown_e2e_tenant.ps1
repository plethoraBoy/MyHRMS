param()
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
if (-not (Test-Path ".env.e2e")) { Write-Output "no .env.e2e"; exit 0 }
$vars = @{}
Get-Content ".env.e2e" | ForEach-Object { if ($_ -match '^([A-Z_0-9]+)=(.*)$') { $vars[$matches[1]] = $matches[2] } }
$slug = $vars.E2E_TENANT_SLUG
$runId = $vars.E2E_RUN_ID
if ([string]::IsNullOrWhiteSpace($slug) -or $slug -notmatch '^e2e') { Write-Output "missing/unsafe slug"; exit 1 }
$sql = @"
BEGIN;
SET LOCAL hrms.allow_destructive = 'on';
DO DOLLAR
DECLARE
  tid uuid;
BEGIN
  SELECT id INTO tid FROM org.tenants WHERE slug = '$slug' AND name LIKE 'E2E %' LIMIT 1;
  IF tid IS NULL THEN RAISE NOTICE 'no e2e tenant for slug=%', '$slug'; RETURN; END IF;
  DELETE FROM auth.refresh_tokens WHERE user_id IN (SELECT id FROM auth.users WHERE tenant_id = tid);
  DELETE FROM auth.user_roles WHERE user_id IN (SELECT id FROM auth.users WHERE tenant_id = tid);
  DELETE FROM auth.users WHERE tenant_id = tid;
  DELETE FROM org.tenant_settings WHERE tenant_id = tid;
  DELETE FROM org.tenants WHERE id = tid;
  RAISE NOTICE 'deleted e2e tenant %', tid;
END DOLLAR;
COMMIT;
"@.Replace('DOLLAR','$$')
$tmp = Join-Path $env:TEMP "teardown_e2e.sql"
[System.IO.File]::WriteAllText($tmp, $sql, (New-Object System.Text.UTF8Encoding($false)))
docker cp $tmp myhrms-postgres-1:/tmp/teardown_e2e.sql | Out-Null
docker compose exec -T postgres psql -U hrms -d admin_hrms -v ON_ERROR_STOP=1 -f /tmp/teardown_e2e.sql | Out-Null
Write-Output "TEARDOWN_OK slug=$slug run=$runId"