# Migration guide (deploying the consolidation)

1. Back up PostgreSQL (platform + tenant DBs) — schema unchanged, but standard practice.
2. `git checkout` the consolidation commits; `cargo metadata` refreshes Cargo.lock (already committed).
3. Build: `docker compose build` (8 app images).
4. Start: `docker compose up -d --remove-orphans` (removes the 13 retired service containers).
5. Verify: gateway `/healthz`, login, one list endpoint per merged service, `/openapi.json` aggregate.
6. Frontend: no changes required (public paths identical). Hard-refresh open tabs.

Tenant data: untouched (same databases, same schemas, same credentials).
New tenants provision onto the shared server by default
(`TENANT_DB_PROVIDER=shared_postgres`); set `local_docker` only to revive
legacy dedicated containers.
