# System audit

Full-repository audit, 2026-12-17. Every statement is based on inspection of the
current tree and executed commands, not on README claims. Companion reports:
DATABASE_REVIEW.md, SECURITY_REVIEW.md, ARCHITECTURE_REVIEW.md,
FEATURE_GAP_ANALYSIS.md, PERFORMANCE_REVIEW.md, UI_UX_REVIEW.md,
IMPLEMENTATION_ROADMAP.md.

## Repository state

- Branch `main`, clean tree at `def50dd` ("perf(db): cache tenant pools, cap
  statement time, add hot-path indexes").
- Monorepo: `apps/web` (Next.js 16), `packages/{ui,shared,api-client}`,
  `backend/` (Rust workspace, edition 2024, sqlx 0.9), `backend/migrations`
  (65 SQL files), `infra/terraform`, `scripts`, `docs`.

## Actual architecture (verified)

- **13 Rust deployables**: gateway, auth, organization, people-workforce,
  communications, finance-payroll, talent-hiring, work-management and five
  school services (core, student, health, pharmacy, reporting). The 13 HR
  domain crates are internal library modules of the merged binaries. No
  orphaned crates.
- **Database topology**: one shared PostgreSQL server; `admin_hrms` platform
  database plus one logical database per tenant with a dedicated
  least-privilege role and encrypted credentials (`shared_postgres` is the
  default provider). Production routing fails closed; legacy shared-database
  routing requires an explicit opt-in. Future dedicated-server providers exist
  behind the same abstraction.
- **Frontend**: 83 routes (4 auth, 31 tenant HR, 24 platform console, 24 School
  Health) on BoardUI, one shared API client (469 methods), no second client.

## Quality gates (executed on this machine)

| Gate | Result |
|---|---|
| `cargo fmt --all --check` | **FAILED at baseline** (32 files) → fixed, now passes |
| `cargo clippy --workspace --all-targets -- -D warnings` | Passes; one manifest warning (unused dep) → fixed |
| `cargo test --workspace --no-fail-fast` | See IMPLEMENTATION_PROGRESS.md for the final run; two auth test failures found at baseline and fixed (stale fixtures) |
| `yarn workspace web typecheck` | Passes |
| `yarn workspace web test` | 15/15 pass |
| `yarn workspace web build` | Passes |
| `python scripts/api_inventory.py` | **FAILED at baseline** — drift in most services' OpenAPI artefacts (run through Docker; the host has no Python). Regenerated with `--write`; now passes: 25 services, 539 operations, no drift |
| `docker compose config` (dev) | Passes |
| `docker compose -f … -f docker-compose.prod.yml config` | Passes (prod file is an overlay; alone it is invalid by design) |
| Live stack | Already running locally: gateway `/healthz` and `/readyz` both 200; 13 service containers healthy |
| Playwright E2E (`yarn workspace web test:e2e`) | **Passed** against a production build + live stack: hire → apply leave → approve → balance (1 test, 21.6 s) after hardening the spec's select-popover handling |

## Baseline CI comparison

The historical observation in the brief (frontend CI green, backend CI red at
`cargo fmt --all --check`) is confirmed: formatting was the first failing gate,
and tests had not run in CI on that commit. Clippy itself is clean.

## Top findings by severity

### Broken / high

1. **Payroll payslip generation was broken at runtime**: the bulk payslip
   INSERT bound the payroll period year to the `employee_id` (uuid) column, so
   `process_run` always failed with a SQL type error. Payroll was listed as
   COMPLETE in the checklist, but the flow had never succeeded. *Fixed* (column
   and parameter alignment) and covered by `payroll_flow`.
2. **Gateway misroutes `/api/v1/organization/locations` and `/designations`**
   (served by people-workforce, but the gateway sent the whole `organization`
   prefix to the organization service → 404). *Fixed* (explicit two-segment
   exception + unit test).
3. **Unauthenticated school-reporting proxy** forwarded arbitrary headers
   (including `x-internal-token`) to the organization service and had an
   `unwrap()` in the request path. *Fixed* (requires `AuthUser`, strips the
   internal token, no panic path).
4. **The outbox consumer was never started** by any binary: domain events never
   became notifications in a real deployment (only tests ran the worker).
   *Fixed* by spawning it in the communications service.
5. **Two auth integration tests failed at baseline**: stale fixtures assuming
   a pre-pagination response shape and a hardcoded permission list. *Fixed* by
   updating them to the current contract (and making the role fixture read the
   seeded permissions from the DB).
6. **Five organization tests tested routes that had moved to other deployables**
   (assets/documents → work-management, workforce → people-workforce) and
   failed with 404. *Fixed* by re-homing them with new library targets and
   splitting the AI-only coverage.
7. **Migration 0063 hardcodes the `dorcas` customer slug.** Accepted as
   historical (applied migrations are checksummed and must not be edited);
   module activation now belongs to the platform admin API. Recorded in
   DATABASE_REVIEW.md.

### Medium

8. Documentation drift: README/ARCHITECTURE/SCOPE described 14 services with
   per-domain ports and "dedicated PostgreSQL server per organization".
   *Corrected* in README, ARCHITECTURE, PROJECT_STRUCTURE and SCOPE.
9. Prometheus output invalid in 17 metrics handlers (`\\n` emitted literally).
   *Fixed*.
10. Gateway body cap (1 MiB) lower than every service's 2 MiB cap. *Fixed*.
11. Database integrity gaps: payroll salary overlap possible, school case
    numbers not unique, stock quantity triple-written, nullable
    `notify.dead_letters.tenant_id`, NULL-tenant default rows not deduplicated,
    cross-tenant role assignment possible, no RLS. See DATABASE_REVIEW.md.
12. Frontend: broken global-search link to `/organization` (404), breadcrumb
    longest-prefix bug, duplicate sidebar entry, orphaned sessions page, dead
    `/theme` entry. *All fixed*.
13. Five school services had hand-written OpenAPI outside the generator (with
    dangling `$ref`s in school-core/student) and zero tests (school-core gained
    its first test this pass). The specs were regenerated and the school
    services now serve the generated documents. See FEATURE_GAP_ANALYSIS.

### Low

14. 75 raw `<button>`s / 23 raw `<input>`s bypass BoardUI in school modules and
    the Studio; 149/152 `<label>`s lack `htmlFor`. Roadmap.
12. No per-route loading/error boundaries; school views lack error states.
13. Playwright E2E not run in CI; no component tests.
14. `ALLOW_LEGACY_TENANT_ROUTING` means the local stack runs without real
    tenant databases (dev only; production fails closed).

## Classification summary

| Area | Class |
|---|---|
| Authentication / IAM / MFA / SSO | COMPLETE |
| Tenant isolation & provisioning | COMPLETE (architecture verified; one dev caveat) |
| Platform control plane | COMPLETE with named PARTIALs (billing providers, quotas beyond seats) |
| HR core (employee, leave, attendance, payroll, recruitment, performance, learning, expense, service desk, onboarding) | COMPLETE core with documented PARTIALs (see FEATURE_GAP_ANALYSIS) |
| Enterprise modules (assets, workforce, projects, engagement, benefits, travel, documents, e-sign, forms, builders, workflows, POSH) | PARTIAL (implemented, uneven tests) |
| School Health services | PARTIAL (implemented; zero tests in 4 of 5; OpenAPI outside the generator) |
| Workflow automation engine | PARTIAL (JSON-defined; no parallel approvals, SLA timers, dead-letter management) |
| Notification channels | PARTIAL (in-app only; email/SMS BLOCKED on providers) |
| Integrations (SCIM, ERP, SAML) | MISSING / PARTIAL (OIDC SSO + outbound webhooks exist) |
| AI suite | PARTIAL (7 endpoints, optional provider) |
| Privacy lifecycle (DPDP/GDPR) | MISSING |
| Observability | PARTIAL (logs, metrics, health; no OTel collector, no alert rules) |
| Frontend tests | PARTIAL (15 unit, 1 E2E spec) |
| Docs accuracy | NEEDS IMPROVEMENT at baseline → corrected where verified |
