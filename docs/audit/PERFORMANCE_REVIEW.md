# Performance review

2026-12-17. Only measured or code-evidenced items; no assumptions.

## Already in place (verified in code)

- **Tenant pool caching** (`hrms-database::TenantPools`): pools cached per tenant, registry re-validated every 5 s, bounded at 32 cached pools by default (`TENANT_POOL_CACHE_MAX`), idle-evicted; stale pools replaced when the registry row changes. Eviction unit-tested.
- **Statement timeout**: every tenant pool sets `statement_timeout` (default 60 s, `DB_STATEMENT_TIMEOUT_MS`, 0 disables) via `after_connect` `set_config`; the master pool is deliberately uncapped for migrations.
- **Entitlement cache**: module/feature decisions cached 5 s, max 4096 entries, expired entries pruned on insert; recursion bounded (depth 3) with cycle detection.
- **Hot-path indexes** (migration 0065): leave requests, payslips, employees, documents, students, audit logs, trigram search indexes for users/employees/students.
- **Frontend**: TanStack Query with `staleTime: 30s`, `retry: 1`, `refetchOnWindowFocus: false`; debounced global search (`useDebouncedValue`); per-session cache clearing on user change.

## Bottlenecks and risks

| # | Finding | Impact | Recommendation |
|---|---|---|---|
| P1 | Self-HTTP calls to `EMPLOYEE_URL` in 9 co-deployed modules (leave, attendance, onboarding, payroll, expense, performance, learning, servicedesk) | Adds a network hop + failure coupling inside one process | Replace with direct employee-library queries (documented remaining issue in ARCHITECTURE_CONSOLIDATION) |
| P2 | Migrations build indexes non-concurrently inside a transaction (0065, 0045 exclusion constraint) | Write-blocking locks on large tenant DBs during deploy | Run heavy builds out-of-band / maintenance window; document per-tenant rollout |
| P3 | FK columns covered only by tenant-leading composite indexes (payroll.items.run_id, expense.items.claim_id, …) | Cascades and FK checks seq-scan children | Add single-column FK indexes (DATABASE_REVIEW #6) |
| P4 | `perf.review_feedback`, `proj.milestones`, `org.workflow_definitions`, `shared.outbox_events` lack tenant-leading indexes | List/fetch scans | Add indexes (DATABASE_REVIEW) |
| P5 | Redundant indexes (`leave.holidays`, `org.designations` duplicate UNIQUE) | Write amplification, planner noise | Drop (new migration) |
| P6 | Outbox consumer is one worker per communications instance | At-least-once throughput bound by one consumer | Scale consumers with `FOR UPDATE SKIP LOCKED` if volume grows |
| P7 | No pagination totals on some list endpoints (UI uses prev/next) | UX only | Add `meta.total` where COUNT is cheap |
| P8 | No virtualization for large tables | DOM cost on 100+ row tables | Virtualize if profiles show it |
| P9 | Trigram indexes not tenant-prefixed | Planner cannot combine with tenant equality optimally | Low priority; revisit with real query plans |
| P10 | Gateway buffers whole request bodies (2 MiB cap) | Memory per concurrent upload | Accept for 2 MiB; stream if uploads grow |

## Missing measurement infrastructure

- No load/performance test harness (k6/artillery/criterion benchmarks) in the repo.
- No slow-query logging configuration documented beyond statement_timeout.
- API latency metrics are not recorded for real traffic (studio test metrics only).
- Gateway `/metrics` is a static gauge.

Recommendation: add a small k6 smoke profile for the top 10 endpoints and enable `log_min_duration_statement` guidance in DEPLOYMENT_GUIDE; do not optimize further without profiles.
