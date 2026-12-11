# Starts every HRMS backend service detached with logs in .logs/.
# Usage: powershell -File scripts/dev-backend.ps1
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
    "REDIS_URL", "CORS_ORIGINS", "HRMS_SECRET_KEY", "AUTH_URL", "ORG_URL", "EMPLOYEE_URL", "LEAVE_URL", "NOTIFICATION_URL",
    "ATTENDANCE_URL", "PAYROLL_URL", "RECRUITMENT_URL", "PERFORMANCE_URL", "LEARNING_URL", "EXPENSE_URL", "SERVICEDESK_URL", "ONBOARDING_URL", "GATEWAY_ADDR", "AUTH_ADDR", "ORG_ADDR", "EMPLOYEE_ADDR",
    "LEAVE_ADDR", "NOTIFICATION_ADDR", "ATTENDANCE_ADDR", "PAYROLL_ADDR", "RECRUITMENT_ADDR", "PERFORMANCE_ADDR", "LEARNING_ADDR", "EXPENSE_ADDR", "SERVICEDESK_ADDR", "ONBOARDING_ADDR"
)) {
    if ($vars.ContainsKey($key)) { Set-Item "env:$key" $vars[$key] }
}

$services = @(
    @{ name = "auth"; crate = "hrms-auth" },
    @{ name = "organization"; crate = "hrms-organization" },
    @{ name = "employee"; crate = "hrms-employee" },
    @{ name = "leave"; crate = "hrms-leave" },
    @{ name = "notification"; crate = "hrms-notification" },
    @{ name = "attendance"; crate = "hrms-attendance" },
    @{ name = "payroll"; crate = "hrms-payroll" },
    @{ name = "recruitment"; crate = "hrms-recruitment" },
    @{ name = "performance"; crate = "hrms-performance" },
    @{ name = "learning"; crate = "hrms-learning" },
    @{ name = "expense"; crate = "hrms-expense" },
    @{ name = "servicedesk"; crate = "hrms-servicedesk" },
    @{ name = "onboarding"; crate = "hrms-onboarding" },
    @{ name = "gateway"; crate = "hrms-gateway" }
)

foreach ($service in $services) {
    $existing = Get-Process -Name $service.crate -ErrorAction SilentlyContinue
    if ($existing) {
        Write-Output "$($service.name): already running (pid $($existing.Id -join ','))"
        continue
    }
    Start-Process -FilePath "cargo" `
        -ArgumentList @("run", "-q", "-p", $service.crate) `
        -WorkingDirectory (Join-Path $root "backend") `
        -RedirectStandardOutput (Join-Path $logDir "$($service.name).out.log") `
        -RedirectStandardError (Join-Path $logDir "$($service.name).err.log") `
        -WindowStyle Hidden
    Write-Output "$($service.name): starting"
}
Write-Output "Logs: $logDir"