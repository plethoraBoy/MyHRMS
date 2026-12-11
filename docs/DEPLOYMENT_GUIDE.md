# Deployment

## Environments

| Env | Database | Secrets | Notes |
|---|---|---|---|
| Local | docker compose Postgres | `.env` (git-ignored) | migrations auto-run at startup |
| CI | ephemeral | CI secrets | build + tests only |
| Staging | managed Postgres | secret manager | smoke-test migrations |
| Production | managed Postgres + backups | secret manager | rolling service deploys |

Never commit `.env`. `.env.example` documents every required variable.

## Container build

Each service has its own Dockerfile under `backend/services/<name>/`:

```bash
docker compose build
docker compose up -d
```

## Migrations

- Versioned SQL in `backend/migrations`, applied by `sqlx::migrate!` on service start.
- Forward-only: never edit an applied migration; add a new numbered file.
- Backup before deploying a migration to production.

## Backup and restore

```bash
# backup
docker exec <postgres> pg_dump -U hrms -Fc hrms > backup.dump
# restore into an empty database
docker exec -i <postgres> pg_restore -U hrms -d hrms_new < backup.dump
```

Verify restores on a schedule against a scratch database; a backup is not a backup
until a restore has succeeded.

## Rollback

1. Redeploy the previous image tags (services are independently deployable).
2. Migrations are forward-only: roll back with a new corrective migration, never by
   editing history.
3. Rotate `JWT_SECRET` to invalidate all sessions if a deployment is suspected compromised.

## Dedicated PostgreSQL server per organization

Every organization is provisioned on its own PostgreSQL server. The platform
database (`DATABASE_URL`) is the control plane only: it stores tenants, server
registry, provisioning jobs and encrypted tenant credentials. It never stores
tenant HR records.

Configuration (`backend/shared/database/src/provisioning.rs`):

| Variable | Purpose |
|---|---|
| `TENANT_DB_PROVIDER` | `local_docker` (default), `self_hosted`, `aws_rds`, `azure_postgres`, `gcp_cloudsql` |
| `TENANT_DB_HOST` | Host clients use to reach tenant servers (default `localhost`) |
| `TENANT_DB_IMAGE` | Postgres image for `local_docker` (default `postgres:17-alpine`) |
| `DOCKER_BIN` | Container CLI used by `local_docker` (default `docker`) |
| `TENANT_DB_PROVISION_COMMAND` | Command that provisions a server and prints JSON `{"host","port","username","password"}` |
| `TENANT_DB_DEPROVISION_COMMAND` | Cleanup command for a failed/decommissioned server |
| `HRMS_SECRET_KEY` | Key used to encrypt tenant credentials at rest (use a secret-manager value in production) |

Local development (Kiri or Docker) needs no cloud account: `local_docker`
starts a dedicated Postgres container per organization on the next free port
(5434, 5435, ...) with a dedicated least-privilege tenant role.

### Cloud providers

Cloud providers run through the same Rust provisioning pipeline via
`TENANT_DB_PROVISION_COMMAND`. The command receives `HRMS_TENANT_ID`,
`HRMS_TENANT_SLUG` and `HRMS_TENANT_DB_NAME` and must print JSON
`{"host","port","username","password"}`.

Bundled Terraform modules: `infra/terraform/aws` (RDS), `infra/terraform/azure`
(Flexible Server) and `infra/terraform/gcp` (Cloud SQL). The bundled wrapper
wires them to the contract:

```powershell
$env:TENANT_DB_PROVIDER = "aws_rds"   # or azure_postgres, gcp_cloudsql
$env:TENANT_DB_PROVISION_COMMAND = "powershell -NoProfile -File scripts/tenant-cloud-provision.ps1"
$env:CLOUD_REGION = "eu-west-1"
$env:TF_VAR_subnet_ids = '["subnet-a","subnet-b"]'
$env:TF_VAR_vpc_security_group_ids = '["sg-123"]'
```

Terraform reads any extra `TF_VAR_*` values (Azure `resource_group`, GCP
`project`, AWS networking). External prerequisites: Terraform, cloud
credentials and the network resources above. Without them provisioning fails
with an explicit message and the organization is not activated.

## Tenant server operations (platform API)

All routes require the platform `super_admin` role and act on one organization:

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/platform/organizations/{id}` | Organization, database and dedicated server details |
| GET | `/api/v1/platform/organizations/{id}/usage` | Server/DB size, connections, schema version (sampled into `tenant_resource_usage`) |
| GET | `/api/v1/platform/organizations/{id}/events` | Infrastructure lifecycle events |
| GET/POST | `/api/v1/platform/organizations/{id}/backups` | List / create tenant database backups (`BACKUP_DIR`) |
| POST | `/api/v1/platform/organizations/{id}/restore` | Restore a backup file (path-validated) |
| POST | `/api/v1/platform/organizations/{id}/decommission` | `{"purge": false}` suspends the server keeping data; `true` removes server and volume |
| POST | `/api/v1/platform/organizations/{id}/provision` | Re-provision a suspended/failed server |

Backups are written as `pg_dump -Fc` files named `<db_name>-<UTC timestamp>.dump`.
Restores and purges are destructive operations: they are audit-logged and should
be restricted to platform operators.

## Production hardening checklist

- [ ] TLS terminated in front of the gateway
- [ ] Strong random `JWT_SECRET` / `INTERNAL_SERVICE_TOKEN` from a secret manager
- [ ] `CORS_ORIGINS` restricted to the real frontend origin
- [ ] Database and Redis on private networks only
- [ ] Automated backups with tested restores
- [ ] Container images scanned and pinned
- [ ] Rate limiting verified behind the real client IP (gateway uses `ConnectInfo`)
