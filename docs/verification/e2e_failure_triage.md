# E2E Failure Triage

## Failing spec
- `apps/web/e2e/workflow.spec.ts` — "hire, apply for leave, approve, balance updates"
- Evidence: `docs/verification/e2e.log`, `apps/web/test-results/.../error-context.md`

## Observed failure (phase A)
After login, dashboard rendered sidebar but main content showed "This page could not be loaded" error alert (no "Welcome back" heading). Browser debug captured chunk load failure:
- `GET /_next/static/chunks/163e9lrv8sw-w.js` returned 500 / missing from `.next`
- `ChunkLoadError` / MIME type text/plain

## Classification
- **Primary (c) environment/test-run issue:** stale `next start` process served a build manifest that did not match the rebuilt `.next` chunks (server was restarted after rebuild but multiple node processes were present; chunk file missing). Fix: kill stale node processes and start a single clean `next start` from the current build.
- **Secondary (a) UI gating bug (real):** "Add company" control was gated by `isPlatformWorkspace(tenantSlug)` in `apps/web/src/modules/organization/components/organization-panel.tsx`, so a normal tenant admin (E2E disposable tenant) could not see it, while the workflow and permission model (`organization.manage`) allow tenant org management. Fix applied: show create-company/department actions under `PermissionGate` for `PERMISSIONS.organizationManage` (not platform-only). Web rebuilt.

## Action
- Restarted clean web server.
- Re-run workflow spec, then full Playwright suite.
