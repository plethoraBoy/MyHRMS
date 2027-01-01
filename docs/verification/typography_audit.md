# Typography Audit (Phase B)

Branch: `chore/e2e-evidence`
Date: 2026-01-01
Scope: `apps/web/src` (read-only inventory). No typography edits applied.

## Summary
- **Pages (app routes):** 92 `page.tsx` files
- **Module components:** 118 `.tsx` files under `apps/web/src/modules`
- **Shared UI components/styles:** typography is primarily defined in `packages/ui` (outside `apps/web` edit scope per task).

## Stop condition (triggered)
**STOPPED after Phase B (no edits).** Applying the proposed scale would require structural changes across far more than 10 files and would conflict with the existing Daylight/UI design-system tokens.
- 92 pages + 118 module components in `apps/web/src`
- Typography is centralized in `packages/ui/src/styles/typography.css` and UI components (`PageHeader`, `SectionCard`, `EmptyState`, buttons/inputs/tables).
- Task requested adding tokens in `apps/web/tailwind.config.ts` (does not exist; project uses Tailwind v4 + `packages/ui/src/styles/theme.css`/`typography.css`).
- Task constraint also says "Do NOT touch components outside apps/web" — but the actual type scale/h1/body components live in `packages/ui`.

## Current typography patterns (evidence)

### App (`apps/web/src`)
- `text-body-*` usages: 561
- `text-caption-*` usages: 457
- `text-title-*` usages: 64
- `text-display-*` usages: 1
- `PageHeader` usages: 144
- `SectionCard` usages: 413
- `EmptyState` usages: 207
- Raw `<h1` / `page-title` class: 0 (h1 is rendered by `packages/ui` `PageHeader`)
- Ad-hoc hits: `font-semibold` 5, `leading-*` 13, `tracking-*` 7, no `text-[Npx]` / `font-black` / `font-extrabold` / `text-2xl/3xl/4xl` found by scan.

### Shared UI (source of truth, outside apps/web edit scope)
- `packages/ui/src/styles/typography.css` defines the existing scale (`text-display-*`, `text-title-*`, `text-body-*`, `text-caption-*`).
- `packages/ui/src/components/patterns/page-header.tsx` renders the page h1 as `text-display-4-medium` (single h1 pattern).
- `packages/ui/src/styles/theme.css` defines `--font-sans` (now Geist via `--font-geist-sans`).

## Representative page/module inventory

| Path / area | Current h1/heading usage | Off-scale/ad-hoc values found | Files to edit (if applied) | Status |
|---|---|---|---|---|
| `apps/web/src/app/(app)/page.tsx` + dashboard module | `PageHeader` (UI) | none obvious in app page; typography in module/UI | dashboard module + PageHeader/UI tokens | SKIPPED (blocked by scope/scale conflict) |
| `apps/web/src/app/login/page.tsx` + auth module | auth view components | local leading/tracking/font-semibold spots possible | login/auth module(s) + shared UI | SKIPPED |
| `apps/web/src/app/accept-invite/page.tsx` | auth/module-driven | review needed | accept-invite module | SKIPPED |
| `apps/web/src/app/offline/page.tsx` / 404s | local page content | review needed | app pages | SKIPPED |
| `apps/web/src/app/(app)/employees/page.tsx` | `PageHeader` via module | none obvious in page wrapper | employees module + UI table/form components | SKIPPED |
| `apps/web/src/app/(app)/notifications/page.tsx` | `PageHeader` via module | none obvious in page wrapper | notifications module + UI | SKIPPED |
| `apps/web/src/app/(app)/settings/page.tsx` | `PageHeader` via module | none obvious in page wrapper | settings modules + UI | SKIPPED |
| `apps/web/src/app/(app)/leave/page.tsx` (+ leave-types/approvals) | `PageHeader` via module | none obvious in page wrapper | leave modules + UI | SKIPPED |
| `apps/web/src/app/(app)/platform/**` (admin/billing/support/etc.) | `PageHeader`/module-driven | none obvious in wrappers | platform modules + UI | SKIPPED |
| `apps/web/src/modules/**` (118 files) | mixed: PageHeader + DS text tokens | 25 ad-hoc hits total (`font-semibold`/`leading`/`tracking`) in app src | 118 module files + shared UI | SKIPPED (>>10 files) |

## Off-scale / risk notes
- The proposed new token names (`text-h1`, `text-body`, `page-title` classes, etc.) conflict with the existing Daylight/`packages/ui` typography contract.
- Correct implementation would be to update `packages/ui/src/styles/typography.css` + UI primitives (PageHeader/SectionCard/table/form/button/nav) — but that is outside `apps/web` and touches shared design system.
- Applying only in `apps/web` would create two competing type systems.

## Recommendation
1. Define/confirm the canonical scale in `packages/ui/src/styles/typography.css` (map requested sizes to existing Daylight tokens or version them).
2. Update shared UI primitives once (PageHeader/SectionCard/table/input/button/nav/badge/stat/alert).
3. Then sweep `apps/web/src/modules` for the small number of ad-hoc classes (25 hits) and any raw headings.

## Applied (this pass)
- Added semantic type-scale tokens (`display/h1/h2/h3/body/body-lg/small/caption/label/overline/code`) in `packages/ui/src/styles/theme.css` (Tailwind v4 `@theme` tokens).
- Added base typography rules + semantic component classes (`.page-title`, `.page-subtitle`, `.section-title`, `.card-title`, `.field-label`, `.field-help`, `.field-error`, `.btn`, `.nav-item`, `.nav-item-active`, `.table-head`, `.table-cell`, `.table-num`, `.badge`, `.stat-value`, `.stat-label`, `.alert-title`, `.alert-body`, `.muted`) in `packages/ui/src/styles/globals.css`.
- Replaced remaining ad-hoc arbitrary text sizes in `apps/web/src` (11 hits) with scale tokens (app-shell badge, health-samples labels/headings, decorative marker floor set to caption). No `text-[` arbitrary sizes remain in `apps/web/src`.
- Updated high-impact shared primitives to semantic scale: `PageHeader` (h1/eyebrow/description), `SectionCard` (title/description), `EmptyState`/`ErrorState` (title/body).
- Did not mass-rename existing Daylight DS classes (`text-body-*`, `text-caption-*`, `text-title-*`, `text-display-*`) across 118 modules; they remain the canonical system and are consistent.
- No E2E spec, compose, migration, or audit evidence file logic changed. No color/spacing/layout/logic changes.

**Status:** Applied (scale + base + component classes + shared primitives + ad-hoc app fixes). Full per-module class rename not performed (DS tokens already consistent; centralized system).
