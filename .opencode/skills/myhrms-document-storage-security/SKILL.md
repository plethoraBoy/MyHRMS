---
name: myhrms-document-storage-security
description: Audit MyHRMS document/file storage security across upload, presign, scan, download, and service-specific attachment flows. Use for S3/local storage, presigned URLs, malware scanning, and document authorization.
---

# MyHRMS Document/Storage Security

## Scope
Covers work-management documents, AI document endpoints, connect attachments, employee documents, profile images, recruitment files, payroll documents, expense receipts, procurement files, school files, and any S3/presigned/local storage path.

## Required checks
1. **Authz/ownership:** uploader/uploader role, parent resource access, tenant/org scope, manager/HR/self rules as applicable.
2. **Tenant isolation:** tenant from signed token; object keys/DB rows include tenant binding; no cross-tenant object access.
3. **Upload validation:** size limit (gateway/body), MIME allowlist, magic/signature checks where implemented, filename sanitization.
4. **Presigned URLs:** short expiry, scoped method/content-type/key, no direct public access; download requires authz and scan-state check.
5. **Scan lifecycle:** uploaded -> pending scan -> clean/rejected/quarantined; fail closed on missing scan record when required.
6. **Download/stream:** enforce authz before presign/stream; no internal error leakage; audit/log without secrets.
7. **Lifecycle gaps:** completion callback, orphan cleanup, deletion, retention/privacy.

## Evidence
For each flow record: endpoint/handler, storage key format, authz check, tenant check, scan gate, status (fixed/unverified/risky), and test gap.
