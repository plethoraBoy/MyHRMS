# Duplication report

Resolved by consolidation:
- 13 copies of health/metrics/OpenAPI router boilerplate → 1 per merged binary
  (domain libraries keep `router()` for standalone tests; merged binaries use
  `domain_router()` + one shared health block).
- 13 Dockerfiles/images → 5 merged images (+ gateway/auth/organization).
- Duplicate tenant-pool/JWT wiring per service → once per merged binary
  (plus each library's own scoped layers, unchanged semantics).

Not resolved here (documented, not hidden):
- Per-library `api::router` health blocks remain for standalone library tests.
- `EMPLOYEE_URL` HTTP lookups between modules that now share a binary
  (leave/attendance/onboarding/payroll/expense/performance/learning/servicedesk
  → employee). Behavior identical; in-process replacement is follow-up work.
- Organization-service tenant domains AI/forms/workflows/reports/dashboards
  still hosted by the platform service (shared cross-domain infrastructure).
