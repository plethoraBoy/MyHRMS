# Migrations

One ordered, forward-only SQL history applied to both the platform database and
every tenant database by `sqlx::migrate!` at service startup.

- Never edit an applied migration; add the next numbered file.
- `docs/MIGRATION_GUIDELINES.md` has the full rules and checksum-drift recovery.
- `docs/DATABASE_STANDARDS.md` defines platform vs tenant ownership.

## Current history

| Range | Content | Class |
|---|---|---|
| 0001 | Core schemas: org, auth, emp, leave, shared outbox/audit/idempotency | tenant + platform |
| 0002–0012 | Notifications, MFA, attendance, payroll, recruitment, performance, learning, expenses, service desk, onboarding, access | tenant |
| 0013–0015 | Shared functions, tenant registry, effective permissions | platform |
| 0016 | Refresh tokens | tenant |
| 0017–0022 | Provisioning jobs, database servers, billing/modules, support, platform settings, support grants | platform |
| 0023–0028 | Module Studio, schema designer, release validation, billing catalogue, entitlement defaults, integrations | platform |

The table is a map, not a fixed list: the latest number is always the newest
migration on disk.

Known numbering gaps (intentional/no missing schema): `0084` (never committed;
adjacent history jumps 0083→0085) and `0089` (replaced by
`0090_query_performance_indexes_v2.sql`, which never applied successfully as 0089).

Tenant business tables always carry `tenant_id`; the platform database holds the
control-plane registry and never a tenant's HR records.
