# Rebuild the compose stack from source, restart it, and remove the
# superseded images so only the current build stays on disk.
#
# Usage: powershell -File scripts/docker-rebuild.ps1 [-Services "communications school-pharmacy"]
param(
    [string[]]$Services = @()
)

$ErrorActionPreference = "Continue"
$targets = if ($Services.Count -gt 0) { $Services } else { @() }

docker compose build @targets
if ($LASTEXITCODE -ne 0) { Write-Error "docker compose build failed"; exit $LASTEXITCODE }

docker compose up -d @targets
if ($LASTEXITCODE -ne 0) { Write-Error "docker compose up failed"; exit $LASTEXITCODE }

# Every rebuild leaves the previous image untagged (<none>): drop those.
docker image prune -f
Write-Output "Rebuild + redeploy done; superseded images pruned."
