# Starts every HRMS backend deployable detached with logs in .logs/.
# Usage: powershell -File scripts/dev-backend.ps1
# The HR domains (employee, leave, attendance, payroll, ...) are internal
# modules of the merged binaries below - they are not separate processes.
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
$logDir = Join-Path $root ".logs"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

# Load .env from the repository root into this process.
$vars = @{}
Get-Content (Join-Path $root ".env") | ForEach-Object {
    if ($_ -match '^([A-Z_0-9]+)=(.*)$') { $vars[$matches[1]] = $matches[2] }
}
$env:DATABASE_URL = "postgres://$($vars.POSTGRES_USER):$($vars.POSTGRES_PASSWORD)@localhost:$($vars.POSTGRES_PORT)/$($vars.POSTGRES_DB)"
foreach ($key in @(
    "JWT_SECRET", "JWT_ISSUER", "ACCESS_TOKEN_TTL_SECONDS", "INTERNAL_SERVICE_TOKEN",
    "REDIS_URL", "CORS_ORIGINS", "HRMS_SECRET_KEY", "AUTH_URL", "ORG_URL",
    "PLATFORM_TENANT_SLUG", "TENANT_DB_PROVIDER",
    # OIDC SSO (Microsoft Entra / Authenticator passwordless, Google, Okta, ...)
    "SSO_ENABLED", "SSO_DISPLAY_NAME", "SSO_ISSUER_URL", "SSO_CLIENT_ID",
    "SSO_CLIENT_SECRET", "SSO_REDIRECT_URI", "SSO_FRONTEND_CALLBACK",
    "SSO_DEFAULT_ROLE", "SSO_AUTO_PROVISION", "SSO_TRUST_EMAIL",
    # SAML 2.0 SSO
    "SAML_ENABLED", "SAML_ENTITY_ID", "SAML_IDP_SSO_URL", "SAML_IDP_CERT",
    "SAML_EMAIL_ATTRIBUTE", "SAML_ACS_URL", "SAML_FRONTEND_CALLBACK",
    "SAML_DEFAULT_ROLE", "SAML_AUTO_PROVISION", "SAML_CLOCK_SKEW_SECONDS",
    "SCIM_TOKEN"
)) {
    if ($vars.ContainsKey($key)) { Set-Item "env:$key" $vars[$key] }
}

# Same ports as docker-compose.yml, so the gateway's upstream defaults and
# the frontend's NEXT_PUBLIC_API_BASE_URL keep working.
$services = @(
    @{ name = "auth"; crate = "hrms-auth"; addr = "0.0.0.0:8081" },
    @{ name = "organization"; crate = "hrms-organization"; addr = "0.0.0.0:8082" },
    @{ name = "people-workforce"; crate = "hrms-people-workforce"; addr = "0.0.0.0:8083" },
    @{ name = "communications"; crate = "hrms-communications"; addr = "0.0.0.0:8085" },
    @{ name = "finance-payroll"; crate = "hrms-finance-payroll"; addr = "0.0.0.0:8087" },
    @{ name = "talent-hiring"; crate = "hrms-talent-hiring"; addr = "0.0.0.0:8088" },
    @{ name = "work-management"; crate = "hrms-work-management"; addr = "0.0.0.0:8094" },
    @{ name = "school-core"; crate = "hrms-school-core"; addr = "0.0.0.0:8095" },
    @{ name = "school-student"; crate = "hrms-school-student"; addr = "0.0.0.0:8096" },
    @{ name = "school-health"; crate = "hrms-school-health"; addr = "0.0.0.0:8097" },
    @{ name = "school-pharmacy"; crate = "hrms-school-pharmacy"; addr = "0.0.0.0:8098" },
    @{ name = "school-reporting"; crate = "hrms-school-reporting"; addr = "0.0.0.0:8099" },
    @{ name = "gateway"; crate = "hrms-gateway"; addr = "0.0.0.0:8080" }
)

foreach ($service in $services) {
    $existing = Get-Process -Name $service.crate -ErrorAction SilentlyContinue
    if ($existing) {
        Write-Output "$($service.name): already running (pid $($existing.Id -join ','))"
        continue
    }
    # Each deployable needs its own bind address; the others inherit .env.
    $env:BIND_ADDR = $service.addr
    Start-Process -FilePath "cargo" `
        -ArgumentList @("run", "-q", "-p", $service.crate) `
        -WorkingDirectory (Join-Path $root "backend") `
        -RedirectStandardOutput (Join-Path $logDir "$($service.name).out.log") `
        -RedirectStandardError (Join-Path $logDir "$($service.name).err.log") `
        -WindowStyle Hidden
    Write-Output "$($service.name): starting on $($service.addr)"
}
Remove-Item Env:BIND_ADDR
Write-Output "Logs: $logDir"
