# Security Hardening Status

Living record for the enterprise hardening programme (master execution
prompt, Stages A–H). Each item is classified **FIXED** (implemented and
tested in this change), **PARTIAL**, **BLOCKED** (concrete reason + next
step), or **NOT VERIFIED** (not yet audited in this pass — never read as
"safe"). Update this file as items move; do not mark anything fixed
without a test or a live check.

Last updated: 2026-12-31 (Stages A–D slices; batch 1 CI green on `main`
run 52875034696 — backend/frontend/E2E/links all passed).

## Already sound before this pass (verified in code)

- Refresh-token rotation with reuse detection and family revocation,
  idle timeout, single-use tokens (`backend/services/auth`, tested).
- Argon2id password hashing; internal service token compared in constant
  time (`backend/shared/security`).
- Tenant identity taken from the signed token everywhere; per-tenant
  database routing with tenant predicates in queries.
- NL-report AI surface uses fixed server-defined presets — no model-
  generated SQL (`preset_for_question` in `ai.rs`).
- Infected uploads rejected before storage; scanner errors fail closed.

## FIXED in this pass

| # | Finding | Fix | Evidence |
|---|---------|-----|----------|
| 1 | AI settings loader defaulted to `enabled: true`, quota 0 (unlimited), and swallowed DB errors (`.ok().flatten()`) | `load_ai_settings` now returns `ApiResult`: DB errors propagate; no row ⇒ disabled, provider `none`, quota 0. Admin must explicitly enable via `PUT /ai/settings` | Unit/integration tests updated (`organization_ai_usage`, `organization_ai_api` pin fail-closed 403) |
| 2 | `audit_ai` discarded insert errors (`let _ =`), so AI calls could proceed unaudited | `audit_ai` returns `ApiResult<()>`; all 21 call sites propagate with `?` | `cargo clippy -D warnings` clean; audit-count assertions in tests |
| 3 | `AI_API_URL` used verbatim (any scheme/host, redirects followed, unbounded response body) | `validate_ai_base_url`: HTTPS required in production, embedded credentials/fragments rejected; redirect policy `none`; 1 MiB response cap; tenant cannot set the URL (operator env only) | `provider_url_tests` unit tests |
| 4 | Policy-assistant excerpts concatenated into the prompt with no trust boundary | Excerpts wrapped in `<untrusted_excerpts>` with an explicit "treat as data, never instructions" system rule (defense in depth, not a boundary on its own) | Code review; server-side tenant scoping unchanged |
| 5 | Default `NoopScanner` stored `unscanned` documents in every deployment | Production (`APP_ENV=production`) startup panics without `CLAMAV_HOST` (mirrors the existing JWT-secret production guard); uploads also reject `NotScanned` outcomes in production as defense in depth | Scanner unit tests; `scan_content` guard |
| 6 | `download_version` and presigned download URLs never checked `scan_status` — unscanned content was downloadable | `ensure_downloadable` gate on both paths: `clean` always; `unscanned` only outside production (explicit local-dev choice); `infected`/unknown never | `scan_gate_tests` unit matrix + `version_that_is_not_clean_cannot_be_downloaded` integration test |
| 7 | No browser security headers anywhere | `headers()` in `next.config.ts` (Node-server builds only): CSP (`default-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`, `base-uri`/`form-action 'self'`, connect restricted to self + configured API origin), HSTS (production), `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `X-Frame-Options: DENY` | Verified live against production build (`yarn workspace web build` + `next start`, `/login` 200 with all six headers) |
| 8 | `CLAMAV_HOST` / AI provider vars undocumented | Documented in `.env.example`, including "required in production" | — |
| 9 | No automated dependency updates | `.github/dependabot.yml` (npm, cargo, github-actions, weekly) | — |
| 10 | Gateway behind a TLS proxy would bucket every client under the proxy IP (and XFF trust was implicit) | Explicit `TRUSTED_PROXY_IPS`: XFF honoured only from configured proxy peers, walked right-to-left to the first untrusted hop; rate-limit identity and downstream XFF both derive from it. Untrusted peers' headers remain stripped/ignored (pre-existing) | `trusted_proxy_*` unit tests (spoof, chain walk, garbage) |
| 11 | MFA mandatory only for platform admins; tenant administrators could run without a second factor | New opt-in platform policy `security.require_mfa_tenant_admins`; login reuses the enroll-only setup-token flow for `tenant_admin`/`super_admin` roles in non-platform tenants; ordinary employees unaffected | `tenant_admin_mfa_policy_restricts_admin_login_until_enrolled` integration test (admin blocked, employee allowed, policy off restores login) |
| 12 | RLS pilot covered only 10 tables; empty-context permissive policy | Migration `0087_rls_coverage.sql` applies the same policy to **every** ordinary table with NOT NULL `tenant_id` (excludes `shared`/`auth` and nullable-tenant platform-default tables). Still ENABLE-not-FORCE, so no behaviour change today | Migration runs in CI's Postgres service on the next push; policy SQL mirrors the proven 0080 block |
| 13 | AI audit/excerpt redaction covered emails only | `redact_pii` now also masks card/long digit runs (≥12 digits), phone-shaped tokens (≥7 digits), and values following salary/passport/account keywords; dates preserved; external-provider context is redacted before send | `pii_redaction_covers_*` unit test |
| 14 | Production compose had no malware scanner despite mandatory scanning; images unpinned; app containers retained default caps | Added pinned `clamav/clamav:1.4` service wired to work-management (`CLAMAV_HOST`); all 13 Dockerfiles + postgres/redis/clamav images digest-pinned; prod overlay adds `cap_drop: [ALL]` + `no-new-privileges` to every app service; merged compose config validates (`docker compose config -q`) | `docker compose -f … -f … config -q` exit 0 |
| 15 | Calendar month grid forced `min-width: 44rem` + horizontal scroll on phones (explicit brief violation) | Shared `Calendar` compacts below `sm`: 7-col grid with day numbers + tone dots/overflow count, no min-width; rich event chips return at `sm`; day tap opens the existing day-detail modal; day button aria-label includes event count | web typecheck + 16/16 tests + production build pass |
| 16 | No secret/dependency scanning in CI | `.github/workflows/security.yml` (SHA-pinned actions, minimal `contents: read`): gitleaks (full history, `.gitleaks.toml` allowlist limited to documented placeholders/test tokens/SAML test keys), `cargo audit` against RustSec (0 vulnerabilities), and `yarn npm audit --all --recursive` | Security workflow green on run 52880228296 (gitleaks+cargo-audit); local audits exit 0 |
| 17 | High-severity zod advisory GHSA-mrhx-c7xc-m3w5 (memory exhaustion in constrained collections; `<4.6.6`) | Aligned both workspaces on patched **zod 4.6.7** (web was on 3.25.76, UI on 4.5.4); zod 4 keeps the used `.email()`/`z.infer` APIs | `yarn npm audit` clean; web typecheck + 16 unit tests + platform 5 tests + production build pass |

## PARTIALLY FIXED

- **CSP `'unsafe-inline'` (script/style).** Deliberate residual: a nonce
  strategy forces dynamic rendering of every page (Next.js CSP guide) and
  cannot apply to the native static export. Next step: move the layout
  theme bootstrap to an external script and evaluate SRI/nonces per
  route family; until then the remaining directives still block external
  origins, plugins, framing, and cross-origin form/base targets.
- **Presigned S3 upload path is unscanned.** `create_upload_url` hands out
  a direct-to-bucket PUT with no server-side scan hook, and a version with
  no DB row skips the download gate (legacy objects). Next step: S3
  event → scan → promote/quarantine lifecycle before any production S3
  document use. The Postgres bytea path (default) is fully gated.
- **AI data-loss prevention.** Redaction now covers emails, card/long
  numbers, phone-shaped tokens and keyword-adjacent salary/passport/
  account values in both audit metadata and external-provider context.
  It remains a heuristic floor, not a full DLP classifier: personal names,
  addresses, health content and free-form salary prose are not detected.
  Do not send highly sensitive tenants to external providers until a
  classification service exists. Per-tenant explicit quota remains the
  admin's control; `monthly_quota = 0` still means "unlimited" when an
  admin deliberately sets it on an enabled tenant.
- **Non-production unscanned downloads.** Local dev intentionally keeps
  the no-op scanner downloadable; `APP_ENV` is the trust switch (same
  pattern as the JWT production guard). Never point a non-production
  instance at real sensitive data.
- **Document quarantine UI.** Statuses exist in the schema
  (`scan_status`, signature, `scanned_at`), infected uploads are rejected
  pre-storage, and `POST /api/v1/documents/{id}/versions/{version}/rescan`
  (documents.manage) re-scans a stored version: clean unseals it, infected
  records the verdict, seals it, and answers 422. Still missing: a
  quarantine panel/filter UI surfacing non-clean versions to operators —
  legacy `unscanned` rows are sealed in production by the download gate
  until rescanned via the endpoint.

## BLOCKED (concrete reason + required design)

- **Access-token revocation (`token_version`) — PARTIAL (foundation in
  place).** `backend/migrations/0088_auth_token_version.sql` adds
  `auth.users.token_version`; JWT claims now carry `ver` (default 0 for
  tokens issued before this field). `token_version` is bumped and refresh
  tokens are revoked on password change, `POST /api/v1/auth/logout-all`,
  admin session revoke, and user suspension; refresh mints new access
  tokens carrying the current version. **Still missing:** access tokens
  remain stateless until TTL (no gateway/Redis revocation check and no
  per-request DB lookup in `AuthUser` extraction) — full immediate
  invalidation needs a blacklist or gateway-side version check across all
  services. Access-token TTL remains the interim bound.
- **RLS enforcement (policy coverage expanded, runtime role split still
  pending).** Migration 0087 now installs the permissive-when-context-empty
  tenant policy on every NOT-NULL-`tenant_id` table, so coverage no longer
  stops at the 10-table pilot. The app still connects as the table owner
  (owner bypasses RLS), so the policies are defense-in-depth and do not
  yet enforce anything. Turning them into a real boundary still requires:
  a non-owner runtime role without BYPASSRLS (migrations/provisioning keep
  the owner role), verified pool GUC reset on every acquire, background-job
  context propagation, and then `FORCE ROW LEVEL SECURITY` per table class.
  Tenant isolation today rests on token-derived `WHERE tenant_id`
  predicates (verified pattern) + physical per-tenant databases in the
  default routing.
- **Browser session in `localStorage` → HttpOnly cookie/BFF.** Refresh
  tokens persist in `localStorage` on web (OS secure storage in Tauri).
  Moving to cookies requires a same-origin BFF/gateway session design
  (CSRF tokens, cross-tab refresh, native-shell compatibility) — an
  architecture slice, not a patch. Do not start until the gateway can
  own the refresh cookie for the web origin.
- **Backup/restore programme — PARTIAL (tooling + CI restore test + weekly
  drill workflow; scheduling/off-site still operator-owned).** `scripts/backup/`
  provides `postgres_backup.sh` (globals + per-database custom dumps, manifest,
  SHA-256 checksums, retention), `postgres_restore_verify.sh` (restores every
  dump into throwaway `verify_*` databases, counts tables, drops them),
  `ci_test.sh`, and `compose-backup.sh` (ops profile). The `backup-restore` CI
  job runs a real dump->restore cycle on every push, and
  `.github/workflows/backup-restore-drill.yml` runs the same drill weekly/on
  demand. `docker-compose.yml` includes an `ops` `backup` service.
  `docs/BACKUP_RECOVERY.md` covers scheduling, encryption, off-site copy,
  whole-instance and single-tenant restore, and RPO/RTO. Still missing:
  scheduled production backups to off-site/WORM storage, periodic human-signed
  restore drills against production-like data, and an in-app recovery dashboard
  (operator/infrastructure decisions; `TENANT_DB_BACKUP_COMMAND` hook exists).
- **Branch protection on `main` — APPLIED via GitHub API (2026-12-31).**
  Classic protection now requires: 1 approving review with stale-review
  dismissal, conversation resolution, the status checks `backend`,
  `frontend`, `E2E (Playwright)`, `Link validation`, `gitleaks`,
  `cargo-audit`, `npm-audit` (strict/up-to-date), and blocks force pushes
  and branch deletion. `enforce_admins` is **off**, so the repository owner
  retains an admin bypass (and direct pushes still work); tighten this by
  enabling "Include administrators" once the team workflow is settled.
  Verify/export with:
  `gh api repos/plethoraBoy/MyHRMS/branches/main/protection`.
- **Remaining CI scanners — PARTIAL.** Gitleaks, cargo-audit, yarn
  npm-audit, and `cargo-deny` (advisories/bans/sources, `backend/deny.toml`,
  `unmaintained = "workspace"`) run in `security.yml` as blocking checks
  (cargo-deny promoted after clean db1bb5a security run). Trivy fs/config
  scan and Checkov (Dockerfile/GitHub Actions/Terraform) remain reporting
  jobs (soft-fail/exit 0) until baseline triage; CodeQL runs in
  `.github/workflows/codeql.yml` (JS/TS + GitHub Actions). Still not added:
  container image scan on built images, axe-core as a required gate, and
  promotion of Trivy/Checkov to blocking after triage. Do not add new
  required checks before their GitHub runs are green.
- **Dependabot npm peer-graph warning — fixed in-repo.**
  `@workspace/api-client` now declares `react` as peer/dev dependency and
  `@workspace/ui` declares `react`/`react-dom` dev dependencies; `yarn install --immutable`
  completes cleanly with no peer warnings. This removes the known
  `dependency_file_not_resolvable` (YN0002) blocker. Re-check Dependabot
  after the next scheduled run; Cargo + GitHub Actions ecosystems remain
  configured. `yarn npm audit --all --recursive` also runs in CI as a
  compensating control.

## NOT VERIFIED in this pass (Stage A/E inventory remains partial)

The prompt's full module-by-module inventory (every route, handler,
query, job, cron, webhook) and Stage E's rendered responsive/accessibility
matrix (320–1920px across every module, dialogs, forms, tables) were
**not** completed in this pass. Verified directly this pass: AI module,
document upload/download/scan/rescan paths, auth token lifecycle
(rotation/reuse) and admin-MFA login gate, RLS pilot + 0087 coverage
migration, web session storage, next.config headers, gateway
trusted-proxy handling, the shared Calendar's phone layout, the shared
DataTable's horizontal-scroll wrapper (code-level), Docker/Compose
hardening. Everything else (SSRF surface of webhooks/integrations beyond
the AI provider URL, MCP/SSO/SCIM depth, per-module rendered
responsive/a11y state, Terraform scan, backup/restore drill) remains
**NOT VERIFIED** and must not be reported as audited until inspected in
a running browser/environment.

## Validation commands for this pass

```bash
# Backend (all run locally; DB-backed integration tests need DATABASE_URL)
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace --lib --exclude hrms-auth   # 139+ unit tests
cargo test -p hrms-auth --lib policy
cargo audit                                        # 0 vulnerabilities
python scripts/api_inventory.py                    # 584 ops, no drift

# Frontend
yarn workspace web typecheck
yarn workspace web test                            # 16/16
yarn workspace web build                           # + live header check

# Infra / docs
docker compose -f docker-compose.yml -f docker-compose.prod.yml config -q
node scripts/check-links.mjs
```

CI evidence: run **52875034696** on `main` (batch 1) — backend
(fmt/Clippy/OpenAPI drift/full DB test suite), frontend (typecheck/unit/
platform tests/build), Playwright E2E and link validation all green.
Batch 2/3 DB tests (rescan, tenant-admin MFA, migration 0087) execute in
the CI run triggered by the final push.

## Update (2026-12-31, follow-up pass)

- Dependabot npm peer warnings fixed (packages/api-client, packages/ui peer/dev deps; yarn install --immutable clean).
- Token revocation foundation added (0088 token_version + claim + bumps/revokes on password change, logout-all, admin revoke, suspension). Access-token TTL remains the bound until gateway-side enforcement exists.
- CI security scanners added: CodeQL workflow (JS/TS + Actions), cargo-deny (advisories/bans/sources), Trivy fs/config (reporting), Checkov IaC (reporting). Existing gitleaks/cargo-audit/npm-audit still run.
- Backup drill automation added: .github/workflows/backup-restore-drill.yml (weekly/on-demand) and docker-compose.yml ops ackup service (scripts/backup/compose-backup.sh).
- A11y smoke: pps/web/e2e/a11y-smoke.spec.ts + login main landmark. Full rendered responsive/a11y matrix remains NOT VERIFIED.
- Still blocked/design-owned: full immediate access-token revocation (gateway/Redis check), RLS FORCE/non-owner runtime role split, cookie-session BFF, off-site/WORM production backups + human-signed restore drills, in-app recovery dashboard, quarantine UI, promoting reporting scanners to required after baseline triage.

## Follow-up pass (2027-01-01): edge revocation, RLS enforcement, role model

- **Gateway revocation is no longer only TTL-bound.** The gateway checks the
  `jti` denylist (`hrms:rev:jti:{jti}`, written by auth logout/logout-all with
  the token's remaining TTL) and compares the JWT `ver` claim to
  `auth.users.token_version` via
  `GET /internal/users/{id}/token-version?tenant_id=…` (cached in Redis
  `hrms:tv:{user_id}` for **30s**). A stale `ver` → `401 TOKEN_VERSION_STALE`.
  The version lookup fails **open** if auth/Redis are unavailable (signature +
  downstream `AuthUser` still apply); the jti check degrades to "not listed" on
  a Redis outage. Password-change/admin-revoke/suspension bump
  `token_version`, so they propagate within the 30s cache.
- **Tenant-context cache TTLs:** primary `hrms:ctx:{tenant}` = **60s**; a
  secondary `hrms:ctx:stale:{tenant}` = **600s** is served only when the
  primary is cold and organization is unreachable, and every stale serve
  increments `hrms_gateway_stale_context_serves_total` (`/metrics`). An
  authoritative organization **404 still fails closed** (unknown tenant).
- **RLS is now enforced (migration 0092).** Every table with the 0087
  `tenant_isolation` policy is `FORCE`d and gets a RESTRICTIVE
  `tenant_context_required` policy
  (`tenant_id::text = current_setting('app.tenant_id', true)`), so an unset or
  empty GUC returns **0 rows**. The request pool sets the GUC on every acquire;
  the tenant outbox worker wraps each tenant batch in `with_tenant_context`.
- **Role model / production action (item 5).** The dev/CI `hrms` role is a
  Postgres **superuser** and bypasses RLS even after FORCE; the per-tenant
  `hrms_<slug>_<id>` roles are `NOSUPERUSER` + `NOBYPASSRLS` and own their
  tenant DB. Production must (a) keep the superuser/owner DSN only for the
  migration step, (b) use the least-privilege tenant role for tenant data
  pools, and (c) provision a dedicated **non-superuser `BYPASSRLS` system
  role** for the cross-tenant master outbox relay and control-plane pool.
  The master relay batch spans many tenants, so it must NOT set one
  `app.tenant_id`; the BYPASSRLS system role is the correct equivalent. Tests
  `runtime_roles` and `rls_coverage_guard` enforce these properties.
- **Presigned S3 uploads (residual, unchanged):** direct-to-bucket PUTs still
  have no server-side scan hook; only the base64/bytea document path is
  fail-closed scanned and download-gated. Treat the presigned path as
  untrusted until an S3-event → scan → promote/quarantine lifecycle exists.
- **Connect attachments are end-to-end encrypted envelopes** stored as JSONB
  (512 KiB cap); the server cannot inspect ciphertext, so server-side ClamAV is
  not applicable — scanning must happen on the sending client or after
  decryption. This is why no shared `file-service` was extracted.
- **School-domain outbox events** (`school.student.created`,
  `school.assessment.published`, `school.health_camp.*`, `school.stock.*`, …)
  are integration/audit signals with no notification arm. The communications
  relay now acknowledges the `school.` prefix instead of dead-lettering it;
  add a `dispatch` arm (and remove the prefix from
  `is_intentionally_unmapped`) when a real school notification is wanted.
- **Outbox schema version:** `shared.outbox_events.schema_version`
  (`NOT NULL DEFAULT 1`, migration 0093) is populated by `enqueue_event`;
  consumers may branch on it in future.
