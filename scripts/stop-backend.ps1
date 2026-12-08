# Stops the HRMS backend services started by scripts/dev-backend.ps1.
Get-Process -Name hrms-* -ErrorAction SilentlyContinue | ForEach-Object {
    Stop-Process -Id $_.Id -Force
    Write-Output "stopped $($_.ProcessName) ($($_.Id))"
}
