# Restartable legacy tenant data migration between PostgreSQL databases.
# Copies every tenant-owned table (has a tenant_id column) for one tenant,
# table by table, with a checkpoint file and row-count reconciliation.
#
# Usage:
#   powershell -File scripts/migrate-legacy-tenant.ps1 `
#     -SourceContainer dorcos_hrms-postgres-1 -SourceDatabase legacy_fixture `
#     -TargetContainer dorcos_hrms-postgres-1 -TargetDatabase target_fixture `
#     -TenantId <uuid> [-ReconcileOnly] [-CheckpointFile path]
#
# Notes:
# - Per table: delete the tenant's rows in the target, then stream the source
#   rows. Re-running after a failure resumes from the checkpoint and is safe.
# - Target session uses session_replication_role=replica so rows can be copied
#   in any table order without FK ordering problems.
# - Text COPY format; non-ASCII data is preserved only if the psql client
#   encoding is UTF8 on both sides (set PGCLIENTENCODING=UTF8).

param(
    [Parameter(Mandatory = $true)][string]$SourceContainer,
    [Parameter(Mandatory = $true)][string]$SourceDatabase,
    [Parameter(Mandatory = $true)][string]$TargetContainer,
    [Parameter(Mandatory = $true)][string]$TargetDatabase,
    [Parameter(Mandatory = $true)][string]$TenantId,
    [string]$CheckpointFile,
    [string]$DbUser = "hrms",
    [string]$DockerContext = "kiri",
    [switch]$ReconcileOnly
)

$ErrorActionPreference = "Stop"
$docker = @("--context", $DockerContext)
$script:failed = 0
if (-not $CheckpointFile) {
    $CheckpointFile = Join-Path $env:TEMP "hrms-legacy-migration-$TenantId.json"
}
$env:PGCLIENTENCODING = "UTF8"

function Query([string]$container, [string]$database, [string]$sql) {
    $out = $sql | & docker @docker exec -i $container psql -U $DbUser -d $database -tA -q -v ON_ERROR_STOP=1
    if ($LASTEXITCODE -ne 0) { throw "query failed on $container/$database" }
    return @($out | Where-Object { $_ -ne "" })
}

function Run([string]$container, [string]$database, [string[]]$sqlParts, [string]$stdin) {
    $args = @("exec") + $(if ($stdin) { "-i" } else { @() }) + @($container, "psql", "-U", $DbUser, "-d", $database, "-q", "-v", "ON_ERROR_STOP=1")
    foreach ($part in $sqlParts) { $args += @("-c", $part) }
    if ($stdin) { $stdin | & docker @docker $args } else { & docker @docker $args }
    if ($LASTEXITCODE -ne 0) { throw "command failed on $container/$database" }
}

Write-Output "Source: $SourceContainer/$SourceDatabase"
Write-Output "Target: $TargetContainer/$TargetDatabase"
Write-Output "Tenant: $TenantId"

$tables = Query $SourceContainer $SourceDatabase @"
SELECT table_schema || '.' || table_name
FROM information_schema.columns
WHERE column_name = 'tenant_id'
  AND table_schema NOT IN ('pg_catalog', 'information_schema')
ORDER BY 1
"@
Write-Output "Tenant-owned tables: $($tables.Count)"

$checkpoint = @{}
if (Test-Path $CheckpointFile) {
    $saved = Get-Content $CheckpointFile -Raw | ConvertFrom-Json
    foreach ($prop in $saved.PSObject.Properties) { $checkpoint[$prop.Name] = $prop.Value }
    Write-Output "Resuming from checkpoint: $($checkpoint.Count) table(s) already copied"
}

$done = 0
foreach ($table in $tables) {
    if ($checkpoint.ContainsKey($table) -and -not $ReconcileOnly) {
        $done++
        continue
    }
    if (-not $ReconcileOnly) {
        $countLines = @(Query $SourceContainer $SourceDatabase "SELECT count(*) FROM $table WHERE tenant_id = '$TenantId'"); $count = [int]$countLines[0]
        if ($count -eq 0) {
            $checkpoint[$table] = 0
            continue
        }
        # Data crosses the process boundary through a file, not PowerShell's
        # stdin (which normalizes line endings and corrupts COPY text format).
        $dataFile = Join-Path $env:TEMP "hrms-migration-row.txt"
        $dumpSql = "COPY (SELECT * FROM $table WHERE tenant_id = '$TenantId') TO STDOUT"
        $dumpCmd = "docker --context $DockerContext exec $SourceContainer psql -U $DbUser -d $SourceDatabase -q -c `"$dumpSql`" > `"$dataFile`""
        cmd /c $dumpCmd
        if ($LASTEXITCODE -ne 0) { throw "dump failed for $table" }
        $loadCmd = "docker --context $DockerContext exec -i $TargetContainer psql -U $DbUser -d $TargetDatabase -q -v ON_ERROR_STOP=1 -c `"SET session_replication_role = replica`" -c `"DELETE FROM $table WHERE tenant_id = '$TenantId'`" -c `"COPY $table FROM STDIN`" < `"$dataFile`""
        cmd /c $loadCmd
        if ($LASTEXITCODE -ne 0) { throw "load failed for $table" }
        Remove-Item $dataFile -Force
        $checkpoint[$table] = $count
        $checkpoint | ConvertTo-Json | Set-Content -Encoding utf8 $CheckpointFile
    }
    $sourceLines = @(Query $SourceContainer $SourceDatabase "SELECT count(*) FROM $table WHERE tenant_id = '$TenantId'"); $sourceCount = [int]$sourceLines[0]
    $targetLines = @(Query $TargetContainer $TargetDatabase "SELECT count(*) FROM $table WHERE tenant_id = '$TenantId'"); $targetCount = [int]$targetLines[0]
    if ($sourceCount -eq $targetCount) {
        Write-Output "PASS $table ($sourceCount rows)"
    } else {
        Write-Output "FAIL $table source=$sourceCount target=$targetCount"
        $script:failed++
    }
    $checkpoint[$table] = $sourceCount
}

$checkpoint | ConvertTo-Json | Set-Content -Encoding utf8 $CheckpointFile
Write-Output "Checkpoint: $CheckpointFile"
Write-Output "DONE ($script:failed table(s) failed reconciliation)"
if ($script:failed -gt 0) { exit 1 }

