# ADR: WM-DOC-01 S3 Direct-Upload Lifecycle (Team A)

**Status:** Proposed / orchestrator-approved target (read-only reconciliation; no implementation in this ADR)  
**Date:** 2027-01-02  
**Owners:** Main orchestrator (approval gate). Implementation owner TBD (single owner per file when coding starts).  
**Reviewers:** bot-hardening-auditor (mandatory before completion), bot-qa-bug-hunter (mandatory).  
**Related:** WM-DOC-01 (HIGH), WM-DOC-02 (MEDIUM), PR #20 (merged, AI doc visibility).

## Evidence (reconciled)

- `backend/services/work-management/src/modules/document_store/mod.rs`: S3 is presign-only (`presign_upload/presign_download`); object key is tenant-prefixed `tenant/{tenant_id}/documents/{document_id}/v{version}`; comment states binaries remain in Postgres `org.document_versions.content` (`bytea NOT NULL`) and "existing upload/download handlers remain the only content path for now".
- `backend/services/work-management/src/modules/documents.rs`: `create_upload_url` (documents.manage, tenant-scoped doc load) presigns PUT for next version key (S3 mode) but creates no intent/version/scan/quota record; returns 409 for Postgres mode. `create_download_url` fail-closes when scan record missing or not downloadable, then presigns GET (900s TTL). Synchronous JSON/base64 create/add/generate paths scan inline before DB insert and enforce quota via tx + `pg_advisory_xact_lock(hashtext(tenant_id))` + SUM(size_bytes).
- DB (A1-db-schema-lifecycle): no `upload_intent`/quota ledger/reservation table; `org.document_versions` has `content bytea NOT NULL`, `scan_status` CHECK (`unscanned|clean|infected`), unique `(document_id,version)`; no idempotency key for create/add/complete; no doc lifecycle outbox/audit. RLS enabled/forced by 0087/0092 for tenant tables.
- Cloud/infra (A1-cloud-storage-infra): no S3 bucket/IAM/quarantine-clean separation/object-version pinning/scan queue/lifecycle IaC evidenced in repo manifests/terraform; static env creds in code; deployed AWS posture unknown.
- Prior appsec audit (P2-storage-lifecycle-audit): confirmed download fail-closed on missing scan record; confirmed presign upload lacks completion/scan/quota/version-record lifecycle.

## Problem (WM-DOC-01)

A presigned S3 PUT can be issued without a server-side completion/verification state machine. There is no DB binding for an externally uploaded object (intent, expected size/type/hash, expiry), no post-upload metadata verification, no scan-on-completion, no quota reservation/commit for presigned path, and no idempotent completion. Result: incomplete/orphan/unscanned object risk and unusable lifecycle when S3 mode is enabled.

## Approved target state machine (orchestrator gate)

Use existing states where equivalent; add missing states additively.

`upload_requested` -> `upload_authorized` (intent persisted, tenant/resource authorized, quota reserved) -> `upload_pending` (presigned PUT issued, short TTL) -> `upload_completed` (client completion callback with intent id + idempotency key) -> `object_verified` (HEAD/metadata: exists, expected key, size, content-type/checksum where supported) -> `scan_pending` -> `scanning` -> terminal: `clean` | `rejected` | `failed` | `expired` | `deleted`.

Rules:
- Presigned upload does NOT make document downloadable.
- Only `clean` (or explicitly policy-allowed equivalent) is downloadable/usable; missing scan record fails closed.
- Completion is authenticated, tenant-scoped, idempotent; concurrent completion creates exactly one version (unique constraint + tx).
- Client cannot declare clean scan result or override scan state.
- Quota reserve on intent creation; commit on successful version creation; release on expire/reject/fail/cancel.
- Expired incomplete uploads cleaned by storage lifecycle + backend reconciliation.
- Object keys server-generated, tenant-prefixed, random component; never use client filename in key.
- Scanner unavailable/unknown => fail closed (no downloadable version).
- Emit operator-visible metrics/logs for aged pending/scanning intents.

## Required schema/API (minimal additive)

1. New `org.document_upload_intents` table (tenant_id, document_id, intended_version, object_key, expected_size_bytes, content_type, expected_sha256/checksum, status, idempotency_key, scan_status/signature, expires_at, created_by/completed_version_id, failure_reason, timestamps) with RLS/FORCE RLS, tenant FKs, unique idempotency/intent constraints, status check, indexes for tenant/status/expiry.
2. Quota reservation table or counter with tx-safe reserve/commit/release.
3. Version storage metadata evolution (additive): allow representing externally stored object (storage_backend/object_key/hash/nullable content) with CHECK constraints; keep DB-byte path compatible.
4. Endpoints: create intent (returns presigned PUT + intent id), complete intent (idempotent), status/get intent (optional), rescan/reconcile admin path as needed.
5. Outbox/audit events for intent/scan/quota transitions.

## WM-DOC-02 (MEDIUM) assessment

- Risk: presigned GET is bearer URL valid until TTL (900s). Post-issuance scan/status change cannot revoke already-issued URL.
- Practicality: low-medium; bounded by TTL and existing scan gate at issuance.
- Recommendation (no breaking change now): keep short TTL (<=5 min), keep issuance-time scan check, prefer server-mediated download/proxy for sensitive docs when feasible; if S3 direct GET remains, use version-specific immutable keys and do not reuse keys. Do not break existing download integration without product decision.

## Hard blockers / unknowns

- Deployed S3 bucket/IAM/KMS/public-access-block/versioning/lifecycle config unknown from repo (infra gap).
- No async scan queue/worker infra evidenced; ClamAV is synchronous in current path.
- Moving bytes out of `bytea` requires schema change and migration/backfill strategy.

## Implementation gate

No Team A code before this ADR is accepted for the target and file ownership is assigned. Next coding slice (when started): additive migration + intent model + completion endpoint + tests, behind existing permissions and tenant checks. Any S3 enablement remains blocked until bucket/IAM/scan pipeline are evidenced.