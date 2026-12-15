# Remaining issues (honest list)

1. Internal HTTP self-calls: leave/attendance/onboarding/payroll/expense/
   performance/learning/servicedesk still resolve employee data via
   `EMPLOYEE_URL` HTTP (now `http://people-workforce:8083` inside the same
   binary for people-workforce modules). Replace with direct library queries
   (employee lib query functions) per module; behavior must stay identical.
2. Organization service still hosts shared tenant domains: AI assistants,
   forms, workflow/report builders (reports/dashboards/workflows) and POSH
   surfaces. These are cross-domain by design today; per-domain extraction
   remains future work. Platform/tenant boundary is enforced by existing
   platform-tenant checks and permissions.
3. Library crates keep standalone `main.rs`-less layout in their old
   `services/<domain>` directories (now internal modules). Renaming to
   `services/<merged>/modules/<domain>` is cosmetic churn; deferred.
4. Connect remains v1 envelope crypto (no Signal/MLS/OpenPGP, no forward
   secrecy, no message signatures, no WebSocket realtime, meetings blocked
   without SFU/TURN) — see docs/MYHRMS_CONNECT.md.
5. External providers still absent: email/SMS/push senders, object storage,
   SCIM, payment gateway, e-signature (FEATURE_MATRIX.md BLOCKED rows).
6. DB-backed per-service test suites (sqlx::test) were not all re-run in the
   consolidation pass; tenant_pools suite needs DATABASE_URL (see testing docs).
