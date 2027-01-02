---
name: myhrms-browser-regression
description: Run MyHRMS browser/Playwright regression checks for key workflows. Use for UI flow verification, console/network inspection, responsive/a11y smoke, and evidence capture.
---

# MyHRMS Browser Regression

## Preconditions
- Use local/disposable environment and synthetic test data only.
- Never expose cookies/tokens/credentials in reports.
- Playwright E2E needs backend running (see `docs/TESTING.md`). Confirm services before claiming E2E pass.

## Workflow
1. Identify affected flows (auth, tenant/org selection, dashboard, employee, attendance, leave, payroll, documents, finance, procurement, inventory, permissions).
2. Run targeted Playwright tests first, then broader suite if warranted.
3. Capture evidence: test command, pass/fail, screenshots/traces, console errors, failed network requests/HTTP codes.
4. Verify DB-backed outcome when applicable; do not claim pass from page load only.
5. Check responsive layouts and basic accessibility (keyboard/focus/labels/errors).

## Useful commands (confirm in repo)
- `yarn workspace web test` (unit)
- Playwright commands per `apps/web` package/docs (run only when backend/env ready)
- `node scripts/check-links.mjs` for link regressions after nav/route changes

## Reporting
Separate product bug vs test/env flake with evidence. Include reproduction steps and impacted route/workflow.
