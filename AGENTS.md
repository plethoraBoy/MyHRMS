# MyHRMS — Agent Instructions

Read this file before changing anything in this repository. Nested `AGENTS.md`
files in `apps/web/` and `packages/ui/` add framework- and design-system-specific
rules; they apply on top of this file.

## 1. What this repository is

Multi-tenant HRMS: Next.js 16 App Router frontend in `apps/web`, Daylight design
system in `packages/ui`, shared domain types in `packages/shared`, typed gateway
client in `packages/api-client`, and a Rust (Axum/Tokio/SQLx) backend in
`backend/` made of deployable services behind an API gateway, with PostgreSQL and
Redis. Yarn 4 workspaces at the root.

Keep the existing architecture. Do not create a second HRMS project, replace
working services, or introduce duplicate API clients, auth stores or UI
libraries.

## 2. Non-negotiable preservation rules

- Keep every existing HRMS module working (HR, school, platform administration).
- The backend is the source of truth for authorization, permissions and tenant
  isolation. Never weaken those checks or trust the client for them.
- Tenant identity comes from the signed token, never from a client-supplied id.
- MyHRMSAdmin (the platform control plane) stays separate from tenant HR
  administration. DORCAS is an ordinary tenant/workspace, not the product name.
- Do not remove features, routes, tests or checks to make a build pass.
- Do not replace real API calls with mocks or leave buttons/routes inert.

## 3. Coding standards

- TypeScript/React: App Router conventions, client components only where needed,
  `@/` imports inside `apps/web`, workspace aliases across packages.
- UI: follow `packages/ui/AGENTS.md` (Daylight semantic tokens, composite type
  utilities, `cx()`).
- Rust: workspace edition 2024; `cargo fmt`; Clippy clean under `-D warnings`.
- Keep changes modular and minimal; match surrounding style.

## 4. Database and API compatibility

- Schema changes go through `backend/migrations` as new versioned files; never
  edit an applied migration. Keep platform and tenant schemas in sync.
- Every tenant-owned row carries `tenant_id`; queries filter on the token claim.
- Preserve existing API contracts. Regenerate OpenAPI artefacts with
  `python scripts/api_inventory.py --write` when routers change; never hand-edit
  generated contracts to silence drift.
- State-changing endpoints keep idempotency protection.

## 5. Security and privacy

- Never commit secrets, tokens, keys, keystores or provisioning profiles.
- Never log credentials or token material.
- Do not disable TLS verification or widen CORS/permissions for convenience.
- Personal data: keep collection minimal, respect retention, and keep the
  existing authorization model intact.

## 6. OpenCode skills

- Before implementation, discover skills available in the environment and load
  the applicable ones with the native `skill` tool.
- Do not invent skill ids or claim a skill was used without loading it.
- Inspect untrusted skill scripts before running them.
- Project skills, if ever added, live in `.opencode/skills/` (nested
  `SKILL.md` structure).

## 7. Required validation before declaring work done

Run the checks that apply to the change:

```bash
yarn install --immutable
yarn workspace web typecheck
yarn workspace web test
yarn workspace web build
cd backend && cargo fmt --all --check
cd backend && cargo clippy --workspace --all-targets -- -D warnings
cd backend && python ../scripts/api_inventory.py
node scripts/check-links.mjs
```

Database-backed Rust tests need `DATABASE_URL` (PostgreSQL). Playwright E2E needs
the backend running; see `docs/TESTING.md`.

Never report a platform, build or CI job as passing without evidence.

## 8. Link Validation and Prevention Rules

These rules are permanent and apply to every future change.

### Before adding or changing links

- Verify internal application routes exist and resolve.
- Verify external URLs are valid and reachable where technically checkable.
- Check navigation entries, buttons, redirects, Markdown links, image and asset
  references, OpenAPI references and configuration URLs.
- Never introduce placeholder, malformed, obsolete or unverified links.

### When modifying existing functionality

- Re-check links affected by the change: nav entries, breadcrumbs, tabs,
  redirects, deep links, docs links, mobile and desktop navigation.
- Do not silently delete a link to hide a failure; fix the destination or
  document a justified removal.

### Automated validation

- The checker is `scripts/check-links.mjs` (Node, no extra dependencies).
- It validates: Next.js App Router internal routes referenced from source,
  navigation and Markdown; Markdown-relative file links; public asset
  references; and eligible external `http(s)` URLs.
- Dynamic route segments are treated as valid patterns, API paths are validated
  by the OpenAPI drift check instead, and authenticated pages are exercised by
  Playwright.
- Narrow exclusions only, each documented in `docs/LINK_VALIDATION.md`.
- CI runs internal validation on every push/PR (`.github/workflows/ci.yml`,
  `links` job) and a scheduled external audit. Genuine broken links fail CI;
  they are never downgraded to warnings.

### Agent responsibilities

- Run `node scripts/check-links.mjs` after changing routes, navigation,
  documentation or URLs.
- Report and fix failures before declaring the task complete.

## 9. Git

Inspect the full diff before committing. Make logical commits. Do not force-push
or bypass branch protection. After pushing, verify the actual GitHub Actions
result; a local pass is not proof of CI success.
