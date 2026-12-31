# MyHRMS Redesign - Progress Checklist

Started 2026-12-20. Legend: [x] done & verified · [~] in progress · [ ] not started · [!] blocked

Updated 2026-12-31 (enterprise UI/UX spec pass). Route inventory regenerated
from source: **92 `page.tsx` routes** (the "87 routes" below is stale).

## Phases

| # | Phase | State |
|---|---|---|
| 1 | Repository audit and architecture understanding | [x] |
| 2 | UI research and competitive analysis | [~] Daylight direction already codified in DESIGN.md; no new research artefact |
| 3 | New visual direction and design system | [~] Existing Daylight system kept; token violations fixed where found (see below) |
| 4 | Application shell and navigation redesign | [~] Shell already had skip link, safe areas, scroll fade; mobile search gap closed |
| 5 | Core HRMS modules redesign | [~] Dashboard terminology fixed; Employees/Leave/etc. already use shared DataTable/EmptyState/ErrorState patterns (verified by inspection) |
| 6 | Remaining HRMS modules redesign | [~] CRM journeys screen converted to Daylight tokens; warehouse inert control removed |
| 7 | MyHRMSAdmin redesign | [~] Root title no longer mislabels the tenant app as MyHRMSAdmin; platform screens already use Suspense + PageHeader |
| 8 | Backend and frontend integration fixes | [~] Perf pass committed earlier (parallel employee-create calls, shared HTTP client, migration 089 indexes, query gcTime, nav prefetch, demo stat data removed) |
| 9 | Responsive and accessibility improvements | [~] Overflow guard + focus scroll-margin added; contrast verified for text tokens; full manual keyboard/SR pass still outstanding |
| 10 | Complete testing and visual QA | [~] Typecheck/test/build/link checks run each batch; screenshot QA blocked (needs running backend + seeded tenant) |
| 11 | Fix all discovered issues | [~] |
| 12 | Final production readiness audit | [ ] |

## Phase 1 findings (2026-12-31 refresh)

- Monorepo: `apps/web` (Next.js 16, React 19, Tailwind 4, react-aria-components,
  TanStack Query, zustand, react-hook-form + zod, motion), `packages/ui`
  (Daylight design system), `packages/shared`, `packages/api-client`.
- Backend: Rust Axum workspace in `backend/` behind an API gateway,
  PostgreSQL + Redis, tenant isolation via signed JWT claims.
- Web surface: **92 page routes** regenerated from `apps/web/src/app/**/page.tsx`.
- Strong existing baselines (verified, not assumed): skip link + `main` landmark,
  `DirectionProvider locale="en-US"`, mobile safe-area handling, 16px input zoom
  guard, DataTable with loading/error/empty states, Employees empty state that
  distinguishes "filtered to nothing" from "first run", login autocomplete +
  `role="alert"`, all 50 mutation views reference pending state, no `<div onClick>`,
  no TODO/"Coming soon" placeholders in module views, light text tokens pass
  WCAG AA (tertiary #5c5f69 = 6.37:1 on white, 5.16:1 on panel).
- Spec-named docs `docs/PROJECT_STRUCTURE.md`, `docs/FEATURE_MATRIX.md` and
  `docs/TESTING.md` do not exist in this tree (documentation drift; content
  lives in README/IMPLEMENTATION_CHECKLIST/docs/audit instead).

## Defects found and fixed (2026-12-31)

- Dashboard showed CRM terminology on HRMS screens: "Customer profile",
  "Customer journey", "Customer touchpoints…" and platform "Customer
  organizations" → employee/activity/tenant wording.
- Global search was desktop-only (`hidden md:block` in the header); phone
  users had no search entry point → search added to the mobile nav drawer.
- Sidebar collapse button lacked `aria-expanded` → added.
- Root `<title>` was "MyHRMSAdmin", mislabelling the tenant application →
  "MyHRMS" with `%s · MyHRMS` template (platform/tenant separation).
- Warehouse header had an inert settings button (no handler) → removed
  (no decorative controls rule).
- CRM Customer Journeys screen used raw hex colors, `bg-white` glassmorphism
  (`backdrop-blur`), arbitrary `text-[13px]` sizes, an unloaded `--font-inter`
  stack, a hardcoded "dorcas" brand (DORCAS is a tenant, not the product),
  and `<th>` without `scope` → converted to semantic Daylight tokens and
  composite type, app font restored, brand corrected, `scope="col"` added,
  and the light/dark rail buttons now actually toggle the theme.
- DataTable loading region announced nothing structured → `role="status"`.
- Page could scroll horizontally from a wide child → `overflow-x: clip` on
  body (clip, not hidden, so sticky header keeps working).
- Skip-link target could land under the sticky header → `scroll-margin-top`
  on `#main-content` (WCAG 2.4.11).

## Known limitations (honest list)

- **Customer Journeys** (`/crm`) and the **Warehouse** console (`/warehouse`,
  dorcas tenant only) are static reference recreations: no backend endpoint
  exists for either, so their content is illustrative and most rail/board
  buttons have no backend action to call. Token/design-system compliance was
  fixed; wiring them to real data needs a scoped backend endpoint (not
  invented here). These screens should be replaced or fed by a real API
  before being treated as production features.
- **Dashboard personal profile** finds the signed-in employee by scanning the
  first 200 employees; there is no `/employees/me` endpoint. Fetching is
  server-scoped, but a self endpoint would remove the scan (narrow API
  addition, deferred rather than silently changing contracts).
- Analytics components fetch up to 200 rows client-side as a fallback when
  server aggregation is unavailable; `useWorkforceAnalytics` already uses the
  server endpoint when present. TanStack deduplicates identical keys across
  dashboard/analytics, so this is one shared request, not duplicates.
- **Visual QA**: screenshots at 360–1920px in light/dark were not captured —
  they require the backend stack + seeded tenant (Playwright E2E per
  docs/CROSS_PLATFORM_TESTING.md). Static checks + build were run instead;
  do not treat this as visual sign-off.
- Health Samples uses glass treatments over the semantic surface tokens;
  left as-is (module-specific design, tokens still semantic).

## Validation run for the 2026-12-31 batch

Recorded per-batch in the session report; re-run before release:
`yarn workspace web typecheck`, `yarn workspace web test`,
`yarn workspace web build`, `node scripts/check-links.mjs`,
`python scripts/api_inventory.py` (no backend files changed in this batch).
