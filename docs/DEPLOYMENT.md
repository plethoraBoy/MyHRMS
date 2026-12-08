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

## Production hardening checklist

- [ ] TLS terminated in front of the gateway
- [ ] Strong random `JWT_SECRET` / `INTERNAL_SERVICE_TOKEN` from a secret manager
- [ ] `CORS_ORIGINS` restricted to the real frontend origin
- [ ] Database and Redis on private networks only
- [ ] Automated backups with tested restores
- [ ] Container images scanned and pinned
- [ ] Rate limiting verified behind the real client IP (gateway uses `ConnectInfo`)
