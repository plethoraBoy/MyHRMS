# Security audit and gap register

Last reviewed: 2026-12-11. Scope: authentication, authorization, tenancy,
outbound requests, secrets, request handling.

## Verified controls

| Area | Implementation |
|---|---|
| Passwords | Argon2id (`hrms_security::hash_password`) |
| Access tokens | HS256 JWT, issuer + expiry validated, no clock-skew leeway |
| Refresh tokens | Hashed at rest, single-use rotation, reuse revokes the family |
| Sessions | List/revoke own refresh-token sessions; logout revokes the family |
| MFA | TOTP plus single-use hashed recovery codes, enforced at login |
| RBAC | Permission checks in every service (`hrms_security::require`) |
| Tenancy | Tenant id from the signed `tid` claim only; every query filters it |
| Platform access | `super_admin` **and** membership of the platform tenant |
| Support access | Explicit grant: scoped, time-limited, revocable, audited |
| Tenant credentials | Encrypted at rest with pgcrypto (`HRMS_SECRET_KEY`) |
| Rate limiting | Redis-backed at the gateway (120 req/min per IP) |
| CORS | Origin allowlist, explicit methods/headers |
| Request size | Gateway 1 MB; every service now 2 MB (`DefaultBodyLimit`) |
| Observability | Per-request structured access log with `x-request-id` and latency |

## Fixed in this pass

- **SSRF in webhook delivery** (`services/organization/src/webhook.rs`):
  endpoints must be plain http(s) URLs without credentials; the host is resolved
  once, every resolved address must be public (loopback, private, link-local,
  CGNAT, multicast, reserved, IPv4-mapped IPv6 and cloud metadata rejected), the
  validated address is pinned for the request (DNS rebinding), redirects are
  disabled, and the request has a 10s timeout. Unit tests cover address classes
  and URL validation. Endpoint syntax is validated on create and update too.
- **Tenant routing fail-closed in production** (`shared/database/src/lib.rs`):
  a missing tenant-database mapping now returns 409 in production instead of
  silently serving the platform database. The platform tenant keeps the
  control-plane database; legacy shared-database deployments must set
  `ALLOW_LEGACY_TENANT_ROUTING=1` explicitly. Local development behaviour is
  unchanged.
- **No development encryption key in production**
  (`shared/database/src/provisioning.rs`): with `APP_ENV`/`ENVIRONMENT`/
  `RUST_ENV` set to production, a missing `HRMS_SECRET_KEY` fails the operation
  instead of deriving a key from the connection string.
- **Uniform request hardening**: body limit and structured access logging on
  all 13 API services.
- **CI**: test environment now provides JWT/internal/encryption keys and the
  platform slug; the frontend job runs the unit tests as well as typecheck and
  build.
- **Request timeouts**: every API service caps a request at
  `REQUEST_TIMEOUT_SECONDS` (default 120s) and returns 504 instead of hanging.
- **Rate limiting during a Redis outage**: the gateway falls back to an
  in-process per-IP budget with the same limit instead of failing open.
- **Encryption-key rotation**: decryption accepts `HRMS_SECRET_KEY_PREVIOUS`
  after the current key, so credentials can be rotated without data loss.
- **Module Studio lifecycle**: the DB constraint and the lifecycle endpoint now
  support `approved` (requires a tested release) and `deployed` (requires a
  published release), alongside draft/published/deprecated/archived.
- **Login workspace default**: the tenant sign-in no longer pre-fills any
  customer's slug; the workspace is always typed or derived from the platform
  variant. Customer organizations are ordinary tenants created from Tenant
  Management, never the platform workspace.
- **Gateway readiness**: `/readyz` pings Redis instead of always returning 200.
- **Liveness semantics**: every service's `/healthz` is now process-only; only
  `/readyz` checks the database, so a database outage cannot restart-loop
  healthy instances.
- **Suspension latency**: tenant-pool registry cache TTL reduced 30s → 5s, so a
  suspended tenant's existing token stops working within seconds (login is
  refused immediately; the registry lookup is uncached there).
- **API test console**: redirects are disabled and a 30s timeout applies, so a
  probe carrying the caller's bearer token cannot be bounced to another host.
- **API Studio activation gate**: definitions are created as `draft`; setting
  `active` requires a recorded successful (2xx) test call in `api_metrics`.
  `POST /apis/{id}/generate` writes a tenant-scoped handler, migration and
  OpenAPI fragment, records hashed artifacts only after the handler passes
  `cargo check` in an isolated crate, and is exposed in the studio UI.
  Dotted identifiers (`leave.apply`) are accepted, matching the seeded registry.
- **Module Studio persistence**: generated handlers are now DB-backed and
  tenant-scoped (`tenant_id` from the signed token, permission checks, the
  `{code}_items` table with tenant FK + index) instead of in-memory stubs, and
  generation emits rustfmt-formatted code so the validation gate passes as-is.
- **Orphaned login compensation**: employee creation now deletes the
  provisioned login account (`DELETE /internal/users/{id}` in auth,
  tenant-scoped, internal-token only) if the employee insert/history commit
  fails, closing the previously documented `shortcut:`.

## Expansion pass (2026-12-12)

- **POSH confidentiality**: `posh.view/manage` are seeded only to the
  `super_admin` role; Internal Committee members must be granted them
  explicitly. `tenant_admin` is deliberately not auto-granted.
- **AI suite**: every endpoint requires `ai.use` (403 otherwise, checked in
  Rust); retrieval is filtered by the token's tenant id; every call writes
  `shared.audit_logs` in the tenant database; letters/suggestions are
  `requires_review` drafts, never issued or saved automatically; without
  `AI_API_URL` the assistant returns retrieved excerpts and says so.
- **Report builder**: preset names map to server-written SQL only; caller
  input never reaches the query text (unknown preset → 422).
- **Workflow builder**: steps carry permission codes enforced from the
  signed token at advance time; instances lock rows (`FOR UPDATE`) in a
  transaction so concurrent advances cannot double-step.
- **Marketplace enable validation**: enabling a tenant module requires an
  existing, published module with a declared backend service and all
  dependencies already enabled for that tenant; otherwise 409/404.
- **Documents**: uploads are base64 JSON capped at 1.4 MB decoded (2 MB body
  limit), stored as bytea in the tenant DB; no external storage is contacted.
- **Notification templates**: rendering substitutes payload primitives into
  `{key}` placeholders; unknown placeholders stay visible (never silently
  dropped), and templates apply only within the owning tenant.

## Remaining gaps (tracked)

| Gap | Severity | Notes |
|---|---|---|
| No distributed tracing (OpenTelemetry) | low | W3C `traceparent` propagation and trace ids in access logs exist; spans/collector do not. |
| API generation covers single-resource CRUD patterns | low | Generated handlers implement list/get/create/update/delete for one tenant table derived from the path. Complex business APIs remain hand-written in the owning service and registered in the studio. |
| CSRF | n/a | Bearer tokens in headers, no cookie-based sessions. Revisit if cookie auth is added. |

## Production prerequisites

- `APP_ENV=production`
- Strong `JWT_SECRET`, `INTERNAL_SERVICE_TOKEN`, `HRMS_SECRET_KEY` from a secret manager
- `CORS_ORIGINS` restricted to the real frontend origin
- TLS terminated in front of the gateway
- PostgreSQL and Redis on private networks with backups and tested restores
