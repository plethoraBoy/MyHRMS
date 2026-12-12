# Live cross-tenant isolation + support-grant smoke test through the gateway.
# Usage: powershell -ExecutionPolicy Bypass -File scripts/cross-tenant-smoke.ps1
# Creates a throwaway tenant ("crosscheck") with its own dedicated PostgreSQL
# server, then verifies tenant B cannot see tenant A's employees, platform
# users need a valid scoped grant, and OpenAPI documents are served.

$ErrorActionPreference = "Continue"
$base = "http://localhost:8080"

$envMap = @{}
Get-Content (Join-Path $PSScriptRoot "..\.env") | ForEach-Object {
    if ($_ -match '^([A-Z_0-9]+)=(.*)$') { $envMap[$matches[1]] = $matches[2] }
}
$password = $envMap["BOOTSTRAP_ADMIN_PASSWORD"]
$platformEmail = if ($envMap["BOOTSTRAP_ADMIN_EMAIL"]) { $envMap["BOOTSTRAP_ADMIN_EMAIL"] } else { "admin@hrms.com" }
$script:failed = 0

function Call($method, $path, $token, $body, $extraHeaders) {
    $params = @{ Method = $method; Uri = "$base$path"; TimeoutSec = 600 }
    $headers = @{}
    if ($token) { $headers.Authorization = "Bearer $token" }
    if ($extraHeaders) { foreach ($k in $extraHeaders.Keys) { $headers[$k] = $extraHeaders[$k] } }
    if ($headers.Count -gt 0) { $params.Headers = $headers }
    if ($null -ne $body) { $params.ContentType = "application/json"; $params.Body = ($body | ConvertTo-Json -Depth 6) }
    try {
        $r = Invoke-RestMethod @params
        return @{ status = 200; data = $r.data }
    } catch {
        $code = 0
        try { $code = [int]$_.Exception.Response.StatusCode } catch {}
        return @{ status = $code; error = $_.ErrorDetails.Message }
    }
}

function Login($slug, $email, $pass) {
    $r = Call "POST" "/api/v1/auth/login" $null @{ tenant_slug = $slug; email = $email; password = $pass }
    if ($r.status -ne 200) { return $null }
    return $r.data
}

function Check($label, $condition) {
    if ($condition) { Write-Output "PASS $label" } else { Write-Output "FAIL $label"; $script:failed++ }
}

$platform = Login "platform" $platformEmail $password
Check "platform login" ($null -ne $platform)

$orgs = (Call "GET" "/api/v1/platform/organizations" $platform.access_token $null).data
$dorcas = $orgs | Where-Object { $_.slug -eq "dorcas" }
Check "dorcas tenant found" ($null -ne $dorcas)

# Second independent tenant with its own dedicated PostgreSQL server.
# Idempotent: reuse the existing tenant instead of provisioning a new server per run.
$existing = $orgs | Where-Object { $_.slug -eq "crosscheck" }
if ($existing) {
    Check "second tenant already provisioned" $true
} else {
    $created = Call "POST" "/api/v1/platform/organizations" $platform.access_token @{
        name = "CrossCheck"; slug = "crosscheck"
        admin_email = "admin@crosscheck.local"; admin_full_name = "Cross Admin"
        admin_password = "CrossCheck12345!"
    }
    Check "second tenant provisioned" ($created.status -eq 200)
}
$other = Login "crosscheck" "admin@crosscheck.local" "CrossCheck12345!"
Check "second tenant login" ($null -ne $other)

$dorcasAdmin = Login "dorcas" "admin@dorcos.local" $password
Check "dorcas login" ($null -ne $dorcasAdmin)

# Seed one employee in the Dorcas tenant database only.
$company = Call "POST" "/api/v1/organization/companies" $dorcasAdmin.access_token @{ name = "Dorcos HQ"; country_code = "IN" }
Check "dorcas company created" ($company.status -eq 200)
$employee = Call "POST" "/api/v1/employees" $dorcasAdmin.access_token @{
    employee_number = "XCHK-" + (Get-Date -Format "HHmmss"); first_name = "Cross"; last_name = "Check"
    designation = "Engineer"; joining_date = "2026-01-05"; company_id = $company.data.id
}
Check "dorcas employee created" ($employee.status -eq 200)
$employeeId = $employee.data.id
Check "dorcas employee id present" (-not [string]::IsNullOrEmpty($employeeId))

$dorcasList = (Call "GET" "/api/v1/employees?page=1&per_page=50" $dorcasAdmin.access_token $null).data
Check "dorcas sees own employee" ((-not [string]::IsNullOrEmpty($employeeId)) -and ($dorcasList.id -contains $employeeId))

$otherList = (Call "GET" "/api/v1/employees?page=1&per_page=50" $other.access_token $null).data
Check "other tenant cannot list dorcas employee" (-not ($otherList.id -contains $employeeId))

$otherGet = Call "GET" "/api/v1/employees/$employeeId" $other.access_token $null
Check "other tenant GET by id rejected (404)" ($otherGet.status -eq 404)

$platList = (Call "GET" "/api/v1/employees?page=1&per_page=50" $platform.access_token $null).data
Check "platform without grant sees no tenant employee" (-not ($platList.id -contains $employeeId))

# Support grants: scoped, expiring, revocable.
$grant = Call "POST" "/api/v1/platform/support/access-grants" $platform.access_token @{
    tenant_id = $dorcas.id; scopes = @("employee.view")
    reason = "Cross-tenant smoke test"; expires_in_minutes = 30
}
Check "support grant created" ($grant.status -eq 200)
$grantHeaders = @{ "x-support-grant-id" = $grant.data.id; "x-support-tenant-id" = $dorcas.id }
$grantedList = (Call "GET" "/api/v1/employees?page=1&per_page=50" $platform.access_token $null $grantHeaders).data
Check "platform with valid grant sees employee" ($grantedList.id -contains $employeeId)

$wrongScope = Call "POST" "/api/v1/platform/support/access-grants" $platform.access_token @{
    tenant_id = $dorcas.id; scopes = @("tickets.view")
    reason = "Wrong scope test"; expires_in_minutes = 30
}
$wrongHeaders = @{ "x-support-grant-id" = $wrongScope.data.id; "x-support-tenant-id" = $dorcas.id }
$wrongCall = Call "GET" "/api/v1/employees?page=1&per_page=50" $platform.access_token $null $wrongHeaders
Check "wrong-scope grant rejected (403)" ($wrongCall.status -eq 403)

$forged = Call "GET" "/api/v1/employees?page=1&per_page=50" $platform.access_token $null @{
    "x-support-grant-id" = "00000000-0000-0000-0000-000000000000"; "x-support-tenant-id" = $dorcas.id
}
Check "forged grant rejected (403)" ($forged.status -eq 403)

Call "DELETE" "/api/v1/platform/support/access-grants/$($wrongScope.data.id)" $platform.access_token $null | Out-Null
Call "DELETE" "/api/v1/platform/support/access-grants/$($grant.data.id)" $platform.access_token $null | Out-Null
$revokedCall = Call "GET" "/api/v1/employees?page=1&per_page=50" $platform.access_token $null $grantHeaders
Check "revoked grant rejected (403)" ($revokedCall.status -eq 403)

$tenantPlatform = Call "GET" "/api/v1/platform/organizations" $dorcasAdmin.access_token $null
Check "tenant token blocked from platform APIs (403)" ($tenantPlatform.status -eq 403)

foreach ($prefix in @("employees", "leave", "payroll", "attendance", "performance")) {
    $count = 0
    $ok = $false
    try {
        $spec = Invoke-RestMethod -Uri "$base/api/v1/$prefix/openapi.json" -Headers @{ Authorization = "Bearer $($dorcasAdmin.access_token)" } -TimeoutSec 60
        $count = $spec.paths.PSObject.Properties.Name.Count
        $ok = $count -gt 0
    } catch { $ok = $false }
    Check "openapi /api/v1/$prefix/openapi.json (paths=$count)" $ok
}

Write-Output "DONE ($script:failed failure(s))"
if ($script:failed -gt 0) { exit 1 }
