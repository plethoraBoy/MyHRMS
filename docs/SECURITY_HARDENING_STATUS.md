# Security Hardening Status

Living record for the enterprise hardening programme (master execution
prompt, Stages A–H). Each item is classified **FIXED** (implemented and
tested in this change), **PARTIAL**, **BLOCKED** (concrete reason + next
step), or **NOT VERIFIED** (not yet audited in this pass — never read as
"safe"). Update this file as items move; do not mark anything fixed
without a test or a live check.

Last updated: 2026-12-31 (Stages A–C slices 1–3 below).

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
- **AI data-loss prevention.** Audit metadata redacts emails only.
  Broader classification/redaction (names, salary, bank/tax IDs, health)
  before external calls is not implemented; retrieval excerpts are
  tenant-scoped and length-bounded, but do not send sensitive tenants to
  external providers until DLP exists. Per-tenant explicit quota remains
  the admin's control; `monthly_quota = 0` still means "unlimited" when an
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

- **Access-token revocation (`token_version`).** Access JWTs are stateless
  (15-min TTL) and accepted by every service via `AuthUser` extraction
  with no DB access in the extractor. Proper fix needs a version claim +
  bump sites (password change, disable, revoke-all) + a per-request check
  (DB or Redis-backed invalidation) designed across all services.
  Plumbing added without enforcement would be fake security, so this is
  deferred as one designed slice. Interim: refresh revocation is
  immediate; access tokens expire within `ACCESS_TOKEN_TTL_SECONDS`.
- **RLS expansion beyond the 0080 pilot.** The pilot is permissive when
  `app.tenant_id` is unset and the app connects as table owner (owner
  bypasses RLS). Forcing RLS/`FORCE` safely first requires a non-owner
  application role split (migrations/provisioning vs runtime), pool
  context guarantees for background jobs, and a per-table inventory —
  a migration-only change would either break platform jobs or change
  nothing. Tenant isolation currently rests on token-derived
  `WHERE tenant_id` predicates (verified pattern) + physical per-tenant
  databases in the default routing.
- **Browser session in `localStorage` → HttpOnly cookie/BFF.** Refresh
  tokens persist in `localStorage` on web (OS secure storage in Tauri).
  Moving to cookies requires a same-origin BFF/gateway session design
  (CSRF tokens, cross-tab refresh, native-shell compatibility) — an
  architecture slice, not a patch. Do not start until the gateway can
  own the refresh cookie for the web origin.
- **Backup/restore programme.** No automated scheduled backups, restore
  drills, or recovery dashboard exist in-repo yet (`TENANT_DB_BACKUP_COMMAND`
  hook exists in provisioning). Needs an operator decision on off-site
  storage + retention, then scheduling and restore tests.
- **Branch protection on `main`.** Repository setting, not code: requires
  admin access to GitHub settings (PR required, checks required, no force
  push/delete). Apply in Settings → Branches; CI (`.github/workflows/ci.yml`)
  already provides the required checks to bind.
- **CI security scanners (CodeQL, Gitleaks, Trivy, cargo-audit/deny,
  Checkov) + SHA-pinned actions.** Existing CI runs fmt/clippy/tests/
  build/link checks. Adding scanners is worthwhile but each workflow is
  untested until it runs on GitHub; land them one at a time with first
  runs observed, pinning SHAs at that point.

## NOT VERIFIED in this pass (Stage A inventory is partial)

The prompt's full module-by-module inventory (every route, handler,
query, job, cron, webhook) and Stage E's rendered responsive/accessibility
matrix (320–1920px, calendar, tables, dialogs) were **not** completed in
this pass. Verified directly this pass: AI module, document
upload/download/scan paths, auth token lifecycle (rotation/reuse), RLS
pilot migration, web session storage, next.config headers. Everything
else (SSRF surface of webhooks/integrations, gateway trusted-proxy
handling, MCP/SSO/SCIM depth, MFA-for-admins enforcement, per-module
responsive/a11y state, Terraform/Docker hardening) remains **NOT
VERIFIED** and must not be reported as audited until inspected.

## Validation commands for this pass

```bash
cargo check -p hrms-organization -p hrms-work-management --all-targets
cargo clippy -p hrms-organization -p hrms-work-management --all-targets -- -D warnings
cargo test -p hrms-organization -p hrms-work-management --lib
yarn workspace web typecheck
yarn workspace web build   # + live header check via `next start`
```

Database-backed integration tests (`#[sqlx::test]`) require
`DATABASE_URL` (PostgreSQL); they run in CI (`.github/workflows/ci.yml`
provides Postgres+Redis services) and were compile-checked locally.
