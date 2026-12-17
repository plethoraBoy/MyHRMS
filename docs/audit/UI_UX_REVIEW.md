# UI/UX review

2026-12-17. Based on source inspection of `apps/web` and `packages/ui`
(BoardUI), not on screenshots.

## Strengths (verified)

- **BoardUI adoption is high in the HR core**: 573 `<Button>`, 77 `<DataTable>`, 309 `<Input>`, 91 `<Modal>`, 162 `<SectionCard>`, 60 `<PageHeader>` usages.
- **Semantic tokens only**: no raw palette classes (`bg-white`, `text-gray-*`) in app code; dark mode is token-driven with full `.dark` overrides.
- **Icon-only buttons all have `aria-label`** (51/51 checked). 441 `aria-label`s, 99 `role="alert"`, focus rings paired with every `outline-none`.
- Toast system has `aria-live="polite"`.
- No fake/demo data in product views: the only static arrays are option/status maps and the `/theme` gallery specimens.

## Issues found

| # | Severity | Finding | Status |
|---|---|---|---|
| U1 | High | Global search navigated Department/Company hits to `/organization`, a nonexistent route (404) | **Fixed**: links go to `/#organization`; the overview panel is anchored |
| U2 | Medium | Breadcrumb titles used first-prefix match, so `/my-work/students/import` showed "Students" | **Fixed**: longest-prefix match |
| U3 | Medium | Duplicate sidebar entry `/platform/organizations` ("All Organizations" + "Tenant Onboarding") | **Fixed**: single entry; the page has its own filters |
| U4 | Medium | `/platform/admin/sessions` orphaned (no inbound link) | **Fixed**: "Admin Sessions" nav entry |
| U5 | Low | Dead `/theme` sidebar entry (never renders: platformOnly inside tenant nav) | **Fixed**: removed; still reachable via Settings → Appearance |
| U6 | Medium | Dark mode applied in `useEffect` → flash of light theme; ignored `prefers-color-scheme`; customer-branded storage key | **Fixed**: pre-hydration inline script in the root layout, system preference on first visit, `myhrms-theme` key with legacy fallback |
| U7 | Medium | No `DirectionProvider`/`dir` attribute though BoardUI consumes `useDirection()` | **Fixed**: `DirectionProvider locale="en-US"` at the app root, `dir="ltr"` on `<html>` |
| U8 | Medium | No skip-to-content link | **Fixed**: focus-visible skip link + `#main-content` |
| U9 | Medium | 149/152 `<label>` elements lack `htmlFor`; ~121 Input/Select usages without label/aria-label | **Open**: systematic a11y pass needed |
| U10 | Medium | School views (all `school-*` modules) have zero query error states - failures render as empty states | **Open**: add `isError` → ErrorState consistently |
| U11 | Medium | 75 raw `<button>` + 23 raw `<input>`, concentrated in school modules and Studio; hand-rolled pagination repeated in 14 views | **Open**: extract a BoardUI pagination component and migrate |
| U12 | Low | `LinkButton` duplicated between `apps/web` and `packages/ui`; theme toggle duplicated; settings suite reimplemented | **Open**: consolidate
| U13 | Low | No per-route loading/error boundaries (only root) | **Fixed**: the (app) group now has its own loading skeleton and error boundary, so a failing page keeps the shell usable |
| U14 | Low | Only 1 Playwright spec; not run in CI | **Spec hardened and passing locally**; CI wiring still open |
| U15 | Low | Platform organisations error state always says "requires the super admin role" regardless of cause | **Open** |
| U16 | Low | No unsaved-changes protection on long forms (verified absent in form views sampled) | **Open** |

## Dark mode state

Token complete; behavior fixed in this pass (U6). Auth pages still have no theme toggle (acceptable).

## Responsive layout

Sidebar collapses below `lg` (`hidden lg:flex` + mobile nav), tables use BoardUI responsive primitives, `viewportFit: cover` for notched devices. No horizontal-scroll defects found in source. Mobile navigation exists as a bottom bar pattern in the shell.

## Verdict

Visual system and composition quality are good; the remaining work is
accessibility wiring (labels), error-state coverage, and de-duplicating
hand-rolled controls in the school modules and Studio.
