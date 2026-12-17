# Security review

Independent re-verification of the security posture, 2026-12-17. Every claim
below was checked against source code in this repository, not against prior
documentation. Evidence is file/line based.

## Verified controls

| Control | Evidence | Verdict |
|---|---|---|
| Password hashing Argon2id | `backend/shared/security/src/lib.rs` (`hash_password`/`verify_password`, PHC string with salt), unit tests assert `$argon2id$` | Pass |
| JWT verification | `hrms-security::verify` validates HS256 signature, issuer and expiry with zero leeway; tenant id comes only from the signed `tid` claim | Pass |
| Internal service auth | `InternalAuth` extractor compares `x-internal-token` in constant time (unit-tested) | Pass |
| Tenant routing | `TenantPools::pool_for` derives the tenant from the JWT; production fails closed for unmapped tenants (`ALLOW_LEGACY_TENANT_ROUTING` is an explicit opt-in); suspended/failed/provisioning mappings return errors, never another tenant's DB | Pass |
| Support access | `tenant_db_middleware` requires a platform identity, an unexpired unrevoked grant, scope matching (view scope never covers writes), and audits each use; `EffectiveTenant` is set only by middleware | Pass |
| Tenant DB credentials at rest | Provisioning stores `secret_ref` encrypted with `pgp_sym_encrypt` (`HRMS_SECRET_KEY`), clears `db_url`; key rotation via `HRMS_SECRET_KEY_PREVIOUS` | Pass (schema still retains `db_url`, see database review) |
| Least-privilege tenant role | Provisioning creates `NOSUPERUSER NOCREATEDB NOCREATEROLE` login roles per tenant; `REVOKE ALL ON DATABASE … FROM PUBLIC` | Pass |
| Entitlements | Segment-based exact route→module mapping, fail-closed on unknown paths and DB errors, short-TTL cache | Pass |
| Request body limits | 2 MB `DefaultBodyLimit` on every service router (verified across services) | Pass |
| CORS | Gateway origin allowlist from `CORS_ORIGINS` | Pass |
| Rate limiting | Gateway Redis limiter with per-instance fallback (`services/gateway/src/main.rs`) | Pass |
| SSRF in webhooks | Outbound webhook targets pin DNS to public IPs, refuse loopback/private/link-local/unspecified, redirects disabled (`organization/src/webhook.rs`) | Pass |
| Refresh token rotation + reuse detection | `auth/src/api/session.rs`, integration test `refresh_tokens_rotate_and_reuse_revokes_the_family` | Pass |
| Account lockout | Atomic SQL increment (documented fix), test `five_failures_lock_the_account_even_for_the_right_password` | Pass |
| SQL injection | Parameterized queries throughout; `AssertSqlSafe` only on static identifiers generated server-side | Pass (spot-checked) |

## Environment baseline (this machine)

- Local stack runs one tenant (`dorcas`) in legacy shared-database routing: `shared.tenant_databases` and `shared.database_servers` are empty, so no tenant database is actually exercised locally. Production fails closed in this situation, but the local stack does not demonstrate real logical isolation by default.
- All three extensions used by migrations (`pgcrypto`, `btree_gist`, `pg_trgm`) are `trusted` on PostgreSQL 17, so the owner tenant role can install them.

## Residual / accepted risks (unchanged unless noted)

| Risk | Severity | Status |
|---|---|---|
| Access tokens are stateless until expiry (≤15 min); refresh families are revocable | Low | Accepted, documented |
| MFA secrets stored plaintext; TOTP replayable within its ±1 window | Low | Accepted; encryption-at-rest should be extended (recommendation) |
| SSO exchange stores the full login response for 2 minutes | Low | Accepted; bounded by single-use hashed codes |
| Per-service `/metrics` and doc endpoints unauthenticated on service ports | Low | Mitigated by prod overlay publishing only the gateway |
| No RLS: isolation is application-level (`WHERE tenant_id`) | Medium | Architectural; verified predicates but single missed predicate leaks |
| `auth.user_roles`/`auth.user_permissions` do not prevent cross-tenant rows | Medium | DB constraint recommended (see DATABASE_REVIEW) |
| `shared.tenant_databases.db_url` can hold plaintext credentials | Medium | Code path cleared; column should be deprecated |
| `notify.dead_letters.tenant_id` nullable | Medium | Migration recommended |
| No email/SMS channel means no password-reset-by-email | Low | Blocked on provider; change-password + invites exist |
| Local dev stack does not exercise per-tenant databases | Low (dev only) | Verified fail-closed behavior in code and tests |

## Findings fixed in this pass

None yet in the security domain; the audit pass found the controls above holding. Fixes in this pass were formatting, stale test fixtures and documentation drift (see IMPLEMENTATION_PROGRESS.md).

## Recommendations (not implemented, ranked)

1. Deprecate `shared.tenant_databases.db_url` and enforce `secret_ref` only.
2. Encrypt MFA secrets at rest with the existing `HRMS_SECRET_KEY` mechanism.
3. Add the cross-tenant role-assignment guard trigger.
4. Introduce RLS as defense-in-depth for tenant tables (large, phased).
5. Structured key rotation procedure for `JWT_SECRET` and `INTERNAL_SERVICE_TOKEN` (documented, not automated).
