# Provisions a dedicated PostgreSQL server for one organisation with Terraform
# and prints the JSON contract consumed by TENANT_DB_PROVISION_COMMAND:
#   {"host","port","username","password"}
#
# Usage:
#   $env:TENANT_DB_PROVIDER = "aws_rds"            # or azure_postgres, gcp_cloudsql
#   $env:TENANT_DB_PROVISION_COMMAND = "powershell -NoProfile -File scripts/tenant-cloud-provision.ps1"
#   $env:CLOUD_REGION = "eu-west-1"
#   $env:TF_VAR_subnet_ids = '["subnet-a","subnet-b"]'
#   $env:TF_VAR_vpc_security_group_ids = '["sg-123"]'
#
# Prerequisites (external): terraform, cloud credentials and network resources
# (AWS VPC/subnets/SG, Azure resource group, GCP project).
param(
    [string]$Provider = $env:TENANT_DB_PROVIDER,
    [string]$Region = $env:CLOUD_REGION
)

$ErrorActionPreference = "Stop"

if (-not $Provider) { throw "TENANT_DB_PROVIDER is required (aws_rds, azure_postgres, gcp_cloudsql)" }
$modules = @{ aws_rds = "aws"; azure_postgres = "azure"; gcp_cloudsql = "gcp" }
$module = $modules[$Provider]
if (-not $module) { throw "unsupported provider '$Provider'" }

$tenantId = $env:HRMS_TENANT_ID
$slug = $env:HRMS_TENANT_SLUG
$dbName = $env:HRMS_TENANT_DB_NAME
if (-not $tenantId -or -not $slug -or -not $dbName) {
    throw "HRMS_TENANT_ID, HRMS_TENANT_SLUG and HRMS_TENANT_DB_NAME are required"
}
if (-not (Get-Command terraform -ErrorAction SilentlyContinue)) {
    throw "terraform is not installed. Install Terraform and configure $Provider credentials (external prerequisite)."
}

$dir = Join-Path $PSScriptRoot "..\infra\terraform\$module"
$log = Join-Path ([System.IO.Path]::GetTempPath()) "myhrmsadmin-$tenantId-$module.log"

# Tenant-specific Terraform inputs (never on the command line, so the admin
# password does not leak into the process list).
$env:TF_VAR_name = "$slug-hrms"
$env:TF_VAR_db_name = $dbName
$env:TF_VAR_admin_user = "hrms_admin"
if (-not $env:TF_VAR_admin_password) {
    $env:TF_VAR_admin_password = ([guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')).Substring(0, 32)
}
if ($Region) {
    $env:TF_VAR_region = $Region
    $env:TF_VAR_location = $Region
}

& terraform -chdir="$dir" init -input=false *> $log
if ($LASTEXITCODE -ne 0) { throw "terraform init failed; see $log" }
& terraform -chdir="$dir" apply -auto-approve -input=false *>> $log
if ($LASTEXITCODE -ne 0) { throw "terraform apply failed; see $log" }

$outputs = (& terraform -chdir="$dir" output -json) | ConvertFrom-Json
[pscustomobject]@{
    host     = $outputs.host.value
    port     = "$($outputs.port.value)"
    username = $outputs.username.value
    password = $outputs.password.value
} | ConvertTo-Json -Compress
