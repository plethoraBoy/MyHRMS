# Feature Matrix (summary)

High-level status snapshot. Source of truth for detail is
`IMPLEMENTATION_CHECKLIST.md` and `docs/audit/FEATURE_GAP_ANALYSIS.md` (where
present). Status: ✅ working/verified · 🟡 partial · ⬜ not started · N/A deferred.

| Area | Status | Notes |
|---|---|---|
| Auth (login, Argon2id, JWT, lockout) | ✅ | Generic errors, no account enumeration |
| MFA (TOTP + recovery codes) | ✅ | Enforced at login when enabled |
| Tenant isolation (token-claim scoped) | ✅ | Every tenant-owned row carries `tenant_id` |
| Tenant DB routing/provisioning | ✅ | `shared_postgres` default; per-tenant DB/role |
| Organization / departments | ✅ | |
| Employees (CRUD, history, transfer) | ✅ | Manager scope; login provisioning compensated |
| Leave (types, balances, apply/approve) | ✅ | Overlap/balance checks, idempotent; monthly accrual implemented |
| Attendance | ✅ | Check-in/out, corrections, summaries |
| Payroll | ✅ | Components, salaries, run lifecycle, payslips |
| Recruitment | ✅ | Requisitions → offers |
| Performance | ✅ | Cycles, goals, reviews, feedback |
| Learning | ✅ | Programs/courses/sessions/certifications |
| Expenses | ✅ | Categories/caps, approvals, reimbursement |
| Service desk | ✅ | Tickets, assignment, comments |
| Onboarding | ✅ | Templates/cases/tasks, scoped self-service |
| Notifications (in-app) | ✅ | Outbox consumer, idempotent, dead-lettered |
| Email/SMS/push delivery | ⬜ | No external channel configured |
| Platform console (tenants/billing/modules/support) | ✅ | See `ADMIN_IMPLEMENTATION_MATRIX.md` |
| Audit trail | 🟡 | Query in auth service; no standalone page/service split |
| Documents / S3 storage | 🟡 | Metadata/workflows exist; binaries in DB pending S3 |
| Reporting/analytics | 🟡 | Server aggregates + client fallback; builders are form-based |
| Web frontend (Daylight) | ✅ | 92 routes, responsive baseline |
| Native shell (Tauri) | ✅ | Build guides present; platform CI workflows |
| OpenAPI contracts / drift gate | ✅ | Generated from routers; CI-enforced |
| CI (fmt/clippy/tests/build/links) | ✅ | GitHub Actions |
| SLO/alerting/runbooks | 🟡 | Health endpoints exist; full SRE stack not evidenced |

For the control-plane capability breakdown see `docs/ADMIN_IMPLEMENTATION_MATRIX.md`.
