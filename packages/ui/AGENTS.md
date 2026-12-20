# Daylight UI rules

Daylight is myHRMS's in-house design system: React + Tailwind CSS v4, with
source-owned components under `src/components/`. These rules apply whenever
you write UI code in this package or consume it from `apps/web`.

## Components first

- Before hand-building a UI element, check `src/components/base/` and
  `src/components/patterns/` and prefer the existing component.
- If a component is missing, add it to `src/components/` as a reusable
  component (with typed props) instead of writing a one-off lookalike in a page.
- Import through the package aliases, e.g.
  `import { Button } from "@workspace/ui/components/base/buttons/button"`.

## Color: semantic tokens only

- Never use raw palette classes (`text-gray-500`, `bg-white`,
  `border-neutral-200`) or hex/oklch literals in components. Every color rides
  a semantic token defined in `src/styles/theme.css`, which also makes dark
  mode automatic.
- Text: `text-text-primary`, `text-text-secondary`, `text-text-tertiary`,
  `text-text-placeholder`, errors `text-text-error-primary`.
- Surfaces: `bg-background-primary-default`,
  `bg-background-secondary-default` / `-hover`,
  `bg-background-tertiary-default`, page ground `bg-background-full`.
- Borders: `border-border-button-default` / `-hover`, hairlines
  `border-separator-border`, tables `border-border-table`, errors
  `border-border-error-default`.
- Icons: `text-foreground-icon-primary` through
  `text-foreground-icon-quaternary`.
- Charts: the `chart-1` … `chart-5` tokens (plus `-active` variants). CTAs and
  selection states: the `accent-50` … `accent-950` ramp.
- Dark mode flips tokens via the `.dark` class on `<html>`. Do not write
  `dark:` overrides with raw colors; if a token pair looks wrong in dark mode,
  pick a different token, not a literal.

## Typography: composite utilities only

- Use the composite type utilities from `src/styles/typography.css`:
  `text-title-1-medium`, `text-title-2-medium`, `text-title-3-semibold`,
  `text-headline-medium`, `text-body-medium`, `text-body-regular`,
  `text-body-2-*`, `text-caption-1-semibold`, and friends. Each sets size,
  weight, line-height and letter-spacing together.
- Never rebuild type by stacking `text-sm font-medium leading-5`; if a style
  seems missing, add it to `typography.css` instead of inventing it inline.

## Spacing and shape

- Stay on Tailwind's spacing scale (`gap-2`, `p-4`, `mt-6`); prefer flex/grid
  `gap` over per-child margins. Arbitrary values (`p-[13px]`) only when
  matching an existing component exactly.
- Cards and panels: `rounded-3xl` with `border-border-button-default`. Inputs
  and menu rows: `rounded-lg` to `rounded-xl`. Pills: `rounded-full`.

## Mechanics

- Direction: wrap the app in `DirectionProvider` from
  `@workspace/ui/components/foundations/direction/direction` with an explicit
  BCP 47 `locale`. Set matching `lang` and `dir` on `<html>`. Use
  `useDirection()` for custom interactions and put its value on custom portal
  roots.
- Use logical styles: `ms`/`me`, `ps`/`pe`, `start`/`end`, `text-start`/
  `text-end`, `border-s`/`border-e`, `rounded-s`/`rounded-e`. Mirror
  navigation glyphs and horizontal drawer motion in RTL. Keep code, OTP
  digits, email addresses and URLs in explicit LTR regions; isolate mixed text
  with `<bdi>` or `dir="auto"`.
- Internal vertical scroll regions soften their top edge with the shared
  `ScrollFade` overlay (`components/foundations/scroll-fade/scroll-fade`)
  instead of sharply clipping content. Keep headers outside the scroll region.
- Merge classes with `cx()` from `@workspace/ui/utils/cx`. No string
  concatenation, no plain `clsx`.
- Icons come from `@remixicon/react`, passed as component references
  (`leadingIcon={RiAddLine}`), not rendered elements.
- Form components build on `react-aria-components`; extend the existing form
  components rather than raw `<input>`/`<select>`.
- Focus states: `outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring`.
