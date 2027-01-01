# E2E Failure Triage

## Failing spec
- `apps/web/e2e/workflow.spec.ts` - "hire, apply for leave, approve, balance updates"
- Evidence: `docs/verification/e2e.log`

## Root cause (confirmed)
- The spec asserted a **platform-only UI flow** ("Add company" / "Add department" on the tenant dashboard) against a **tenant workspace**. OrganizationPanel/Add company is intentionally not the tenant flow; the empty organization slot on tenant dashboard is correct.
- Secondary selector mismatch: employee/leave/review forms render as drawers (`complementary`) in this UI; spec expected only `dialog`. Company field is not present in the employee form (single-company/seeded context).

## Fix (test + seed only, no app bug)
- Removed the platform-only "Add company/department" UI steps from the spec.
- Seeded company+department via API in `scripts/seed_e2e_tenant.ps1` and used the seeded company name in the spec.
- Made panel locators accept `dialog` or `complementary`; removed the non-existent Company picker from employee form (Department remains).
- No app code changes required.

## Result
- `e2e/workflow.spec.ts`: PASS
- Full Playwright suite: **2 passed, 0 failed** (`a11y-smoke.spec.ts`, `workflow.spec.ts`).
