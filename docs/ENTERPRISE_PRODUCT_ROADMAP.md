# Enterprise product roadmap

2026-12-15. Sequencing follows technical dependencies, not demand alone.
Items already shipped are marked done; nothing here is claimed built until
its tests pass (see `TEST_RESULTS.md`).

## Phase A — Hardening (done, pending final suite confirmation)
- [x] Generated OpenAPI per service + drift check in CI
- [x] Gateway Redis readiness, DNS-based service health, Docker HEALTHCHECKs
- [x] Security audit fixes (document/employee scoping, role-subset grants,
      SSO verified-email linking, atomic lockout, tenant-scoped dead letters)
- [x] Production compose overlay (gateway-only exposure, no Docker socket)
- [ ] Full DB suite green on the security-fix binaries; image rebuild + smoke

## Phase B — Adoption blockers
- Tenant setup wizard (org profile → structure → holidays → leave types →
  payroll components → roles → employee import → review), reusing existing
  endpoints; progress persisted server-side.
- Location and designation masters (small CRUD in organization/employee
  services), legal-entity fields on companies.
- Import framework generalization (preview, duplicate detection, error
  report) beyond employee CSV.

## Phase C — Time and leave depth
- Shift definitions + employee shift assignment (attendance service),
  rotational patterns, overtime computation (policy-driven, unit-tested),
  timesheet submission/approval reusing expense-style approval states.
- Monthly leave accrual job (idempotent, tenant-scoped), balance expiry
  policy, half-day leave requests.

## Phase D — Payroll depth
- India statutory pack: PF/ESI/PT/TDS calculators as versioned, unit-tested
  functions over existing statutory-settings configuration; payslip PDF/CSV
  register exports; bank-file export format; maker-checker approval
  (initiator ≠ approver enforced server-side).
- Other countries follow the same calculator interface; no compliance is
  claimed without qualified validation.

## Phase E — Delivery channels & storage
- Email provider adapter (SMTP/SES-class) behind env config: password
  recovery, invitation delivery, notification dispatch with the existing
  outbox/dead-letter machinery. SMS/push follow the same adapter shape.
- S3-compatible document storage adapter (tenant-prefixed keys, signed
  download URLs), migrating `bytea` rows without breaking references.

## Phase F — Governance
- Privacy requests workflow (access/export/correction/erasure/legal hold)
  with tenant-aware retention jobs and audit evidence exports.
- Quota enforcement for storage/API/workflow usage using existing metering.
- SCIM 2.0 provisioning; accounting connectors behind the integrations
  registry with credential status and delivery logs.

## Phase G — Intelligence
- Scheduled reports and Excel/PDF export over the existing report builder.
- AI assistance stays behind the existing provider abstraction and tenant
  audit logging; no autonomous employment decisions.
