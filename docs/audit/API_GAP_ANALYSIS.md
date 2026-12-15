# API gap analysis (consolidation-relevant)

- No public route was lost in consolidation (436 → 436 operations; smoke
  verified list endpoints for every merged domain through the gateway).
- Remaining gaps are pre-existing product gaps, not consolidation regressions:
  meetings in Connect (blocked: no SFU/TURN provider), external email/SMS/
  push senders, object storage for large attachments (v1 caps at 512 KiB in-DB),
  SCIM and payment gateway (provider-blocked, documented in FEATURE_MATRIX).
- Internal-call gap: `EMPLOYEE_URL` HTTP self-calls remain inside merged
  binaries (see REMAINING_ISSUES).
