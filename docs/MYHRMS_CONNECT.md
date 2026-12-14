# MyHRMS Connect — design, threat model, and status

Status: **v1 envelope mail/chat shipped** (branch `feature/myhrms-connect`).
Meetings: **blocked** (no SFU/TURN provider configured — the UI says so rather
than faking a call). Everything below distinguishes what is proven from what
is not claimed.

## ADR-001: crypto envelope (v1)

Decision: hybrid envelope encryption using the platform WebCrypto API
(W3C Web Cryptography; browser/OS-vetted implementations, no hand-rolled
primitives, no new dependency):

- Per message/attachment: a fresh random AES-256-GCM data key (DEK) encrypts
  the payload (12-byte random nonce). The DEK is deleted after wrapping.
- The DEK is wrapped independently for each conversation member's active
  device key: RSA-OAEP with SHA-256, 3072-bit keys generated on the client.
- Private keys are generated and held only on the client device
  (browser-local storage in v1). The server stores public keys (JWK),
  fingerprints, wrapped DEKs, and ciphertext — never plaintext or private keys.
- The server enforces, without being able to read content: every active
  member has exactly a wrapped key on an active device, no outsider wraps,
  and the envelope algorithm is the pinned v1 suite.

What this is **not**: it is not the Signal protocol (no double ratchet, no
prekeys, no forward secrecy for already-wrapped messages if a device private
key is later extracted), not MLS (RFC 9420) for groups, and not OpenPGP
(RFC 9580) for interoperable email. Those remain the upgrade path if true
federated/group semantics are required; the envelope format is versioned
(`v:1, alg:"RSA-OAEP-256+AES-256-GCM"`) so a ratchet/MLS scheme can replace
it without changing storage shape.

## Threat model (v1)

Protected: message/attachment contents at rest and in transit (in addition to
TLS), against database disclosure, backups, and a passive server operator.

Residual risks, accepted and documented:

- **Metadata is visible to the server**: who talks to whom, when, sizes,
  group titles, device fingerprints. Traffic-analysis resistance is out of scope.
- **Key-directory trust**: a fully malicious server could substitute a user's
  public key. Mitigation in v1: the fingerprint (SHA-256 of the public key) is
  published and shown so users can verify out-of-band; server-side key
  transparency/safety-number verification is future work.
- **Endpoint compromise** and the v1 extractable browser key store are out of
  scope; clearing browser storage destroys access to past messages on that
  device (by design — no server-side escrow).
- No sender signatures in v1: authenticity comes from the authenticated
  session + server-side membership checks, not from message-level signatures.
  A compromised server could drop/reorder messages (availability), which the
  client cannot detect in v1.

## Tenant database topology (operator decision)

The Connect directive (§4.2) asked for a dedicated PostgreSQL server per
tenant. The operator has since decided the opposite for this deployment:
**one PostgreSQL server, a separate logical database per tenant** — and the
"dedicated server" column was removed from MyHRMSAdmin's organizations list
to match. The registry supports either: `shared.tenant_databases.db_url` is
resolved server-side from the signed JWT (`resolve_tenant_database_url`),
so a tenant's logical DB can live on the shared server today and be
repointed to a dedicated instance later without code changes. Two invariants
hold in both topologies and are enforced by the existing tenant-pool
middleware, not by convention: (1) the platform DB (`admin_hrms`) holds no
tenant business or Connect content — per-tenant work runs on the tenant's
own pool/database; (2) Connect tables are created by the same versioned
migration set in each tenant DB.

## Blocked / not implemented

- Meetings: no WebRTC SFU/TURN provider is configured; `GET
  /api/v1/connect/meeting-status` returns the honest `available:false`.
- External email federation (SMTP/OpenPGP interop), push notifications for
  new messages, search over ciphertext (impossible by design), message
  reactions/edits/deletes, channels with read-only audiences, MLS groups.

## Verification (executed 2026-12-15)

- Rust: `cargo test -p hrms-connect` — 3/3 envelope-validation tests pass;
  `cargo clippy -p hrms-connect -- -D warnings` clean.
- Web: `yarn workspace web typecheck` clean; `/connect` compiles and serves
  200 from the dev server.
- Crypto self-check against the shipped `apps/web/.../connect/crypto.ts`
  (Node WebCrypto): two-party decrypt round-trip passes; tampered
  ciphertext fails AES-GCM integrity; a third device key cannot decrypt;
  attachment bytes + encrypted metadata round-trip.
- Live smoke through the gateway with two real users (platform tenant;
  second user created for the test and suspended afterwards): device
  registration for both, direct conversation, encrypted mail send → list →
  decrypt-to-original equality, encrypted attachment sent by user 2 and
  decrypted by admin, unknown conversation returns 404, and
  `meeting-status` reports `available:false`. At the DB level, 0 of 1
  stored message envelopes contain the plaintext marker.
- Not live-tested: cross-tenant envelope access (needs a second tenant's
  valid login; the seeded dorcas bootstrap credentials in `.env` are
  stale), driving the browser UI click-through past login, and applying
  migration 0058 to the dorcas tenant DB (tenant pools migrate on first
  use; only the platform DB has run it so far).
