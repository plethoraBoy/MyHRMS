# Logical backup of the master (platform control-plane) database.
#
# The master DB holds the tenant registry, encrypted tenant credentials and
# platform accounts: losing it orphans every tenant. Mirrors the tenant
# databases' own backup endpoints; run this before any direct SQL maintenance.
#
# Usage:
#   powershell -File scripts/backup-master-db.ps1 [-Container myhrms-postgres-1]
#     [-Database admin_hrms] [-DbUser hrms] [-DockerContext kiri] [-OutputDir backend/backups]
#
# Dumps land in backend/backups/ (gitignored). Restore with:
#   docker exec -i <container> psql -U <user> -d <db> -f dump.sql
# (recreate the database first for a full restore).

param(
    [string]$Container = "myhrms-postgres-1",
    [string]$Database = "admin_hrms",
    [string]$DbUser = "hrms",
    [string]$DockerContext = "kiri",
    [string]$OutputDir = "backend/backups"
)

$ErrorActionPreference = "Stop"
$env:PGCLIENTENCODING = "UTF8"

New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$file = Join-Path $OutputDir "admin_hrms-$stamp.sql"

# stdout crosses a process boundary: redirect via cmd (PowerShell's > would
# re-encode and corrupt non-ASCII data).
$dumpCmd = "docker --context $DockerContext exec $Container pg_dump -U $DbUser -d $Database > `"$file`""
cmd /c $dumpCmd
if ($LASTEXITCODE -ne 0) { throw "pg_dump failed" }

$size = (Get-Item $file).Length
Write-Output "Master DB backup written: $file ($size bytes)"
