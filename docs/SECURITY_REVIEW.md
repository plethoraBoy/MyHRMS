# Security review

2026-12-15. Full-repo audit (backend services + shared libraries + gateway),
findings verified in code; fixes shipped on `enhance/autonomous-audit-2026-12-15`
compile-verified, DB suites pending at time of writing (see `TEST_RESULTS.md`).

## Fixed in this pass

| # | Severity | Finding | Fix |
|---|---|---|---|
| 1 | High | Any `documents.view` holder (incl. plain employees) could list/download every tenant document | View-only callers scoped to own documents + policy category; `documents.manage` sees all (`organization/documents.rs`) |
| 2 | High | Plain employees could read any colleague's detail, history, documents and custom values (`employee.view` only) | `fetch_scoped` + list + custom-values now: elevated = tenant, manager = self+reports, plain employee = self only (mirrors workforce analytics) |
| 3 | Medium | Role grants (grant/create-user/invite) never checked the caller holds the role's permissions — a delegate could mint a tenant_admin | Role permission set must be a subset of the caller's (super_admin exempt), matching direct-permission grants |
| 4 | Medium | SSO email-linking accepted absent `email_verified`, enabling takeover via unverified matching email | Email linking/auto-provisioning requires `email_verified == true` |
| 5 | Medium | Login lockout counter written from a stale snapshot, so parallel failures never reached the 5-strike lock | Atomic SQL increment with server-side lock deadline |
| 6 | Medium | Transfer / salary / workforce references accepted cross-tenant ids unchecked | Tenant (and company, for departments) existence validation on every referenced record |
| 7 | Medium | Dead-letter replay was not tenant-scoped (table had no tenant column) | Migration 0053 adds + backfills `tenant_id`; worker stamps it; replay filters by caller tenant on both statements |
| 8 | Medium | AI `excerpt()` panicked on multibyte text (byte offsets from lowercased copy) | Char-boundary snapping on both ends |
| 9 | Low | Generated API handlers emitted no permission check when permission blank | Generation now refuses blank/malformed permission codes |
| 10 | Low | Generated DDL interpolated column defaults behind a 3-char blacklist | Allowlisted literal forms only (number/boolean/timestamp/uuid defaults), rejected at design time otherwise |
| 11 | Low | Gateway forwarded client-supplied `x-internal-token` | Stripped at the gateway alongside forwarded-address headers |
| 12 | Low | Aggregate OpenAPI disclosed anonymously | Bearer token required at the gateway (services still verify tokens themselves) |
| 13 | Low | `DATABASE_URL` silently fell back to a placeholder local DB with a known password | Production (`APP_ENV=production`) fails closed unless a non-placeholder URL is set |
| 14 | Low | Internal-token comparison was early-exit | Constant-time comparison in `hrms-security` (+ unit test) |
| 15 | Low | Year/delta inputs unbounded in balance adjustments (overflow surface) | Year 2000–2100 and |delta| ≤ 366 validated |

## Verified clean (no changes needed)

- **SQL injection:** no user values are formatted into SQL; all `AssertSqlSafe`
  sites interpolate only static SELECT constants with bound parameters.
  Provisioning identifiers/passwords are generated server-side.
- **Auth coverage:** every user-facing handler authenticates and authorizes
  (or is genuinely public: login/refresh, SSO, invite-accept, health). Internal
  routes require the internal token and resolve tenant DBs explicitly.
- **Secrets/logs:** no hardcoded production secrets; no credential values in logs.
- **SSRF:** outbound webhooks pin DNS to public IPs and refuse redirects;
  upstream URLs for AI/SSO come from server configuration.
- **CORS/rate/body:** env-allowlisted CORS, gateway rate limit, 2 MB service
  body limits, Argon2id password hashing, HS256 JWTs with tenant claim.

## Residual / accepted risks (documented, not hidden)

- **SSO exchange codes** store the full login response (incl. refresh token)
  for two minutes in the master DB (finding 11, Low). Mint-at-exchange
  refactor deferred; exposure is bounded by the 2-minute, single-use, hashed-code design.
- **MFA secrets** are stored plaintext and TOTP codes are replayable within
  their ±1 window (finding 12, Low). Encryption-at-rest for secrets exists
  for tenant DB credentials and should be extended here.
- **Access tokens** are stateless until expiry (≤15 min); refresh-family
  revocation is immediate, access-token revocation is not.
- **Per-service `/metrics` and doc endpoints** are unauthenticated on the
  service ports; production topology (`docker-compose.prod.yml`) keeps those
  ports off the host, leaving only the gateway's gated aggregate exposed.
- Deployment-mode note: several isolation properties are strongest with
  per-tenant databases (the default); legacy shared-database routing
  (`ALLOW_LEGACY_TENANT_ROUTING=1`) relies entirely on the tenant predicates
  verified above.
