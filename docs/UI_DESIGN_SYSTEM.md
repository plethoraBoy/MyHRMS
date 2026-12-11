# UI design system

The visual language is BoardUI, owned in `packages/ui` and consumed by
`apps/web`. Components are source-owned: we extend them instead of forking a
lookalike.

## Layers

| Layer | Path | Purpose |
|---|---|---|
| foundations | `components/foundations/` | direction (RTL), icons, scroll fade, template copy |
| base | `components/base/` | primitives: button, input, select, modal, table, tabs, toast… |
| application | `components/application/` | larger BoardUI blocks: app shell, charts, data table, dashboard cards |
| patterns | `components/patterns/` | HRMS-wide compositions built for this product |
| styles | `styles/` | semantic tokens, typography, globals |

## HRMS patterns

| Component | Purpose |
|---|---|
| `PageHeader` | page title, description, eyebrow, actions |
| `SectionCard` | titled surface with header/action/footer |
| `DataTable` | typed columns, loading/error/empty, toolbar/footer slots |
| `EmptyState` / `ErrorState` | consistent empty and failure states |
| `StatusBadge` | one status pill; modules map status → tone |
| `FormField` | React Hook Form + BoardUI input wiring |
| `PermissionGate` / `AccessDenied` | UI visibility only |

Use a pattern when it fits; do not rebuild a slightly different table or empty
state per module.

## Color

Semantic tokens only. No raw palette classes, hex values or `dark:` overrides.

- Text: `text-text-primary`, `-secondary`, `-tertiary`, `-placeholder`,
  `text-text-error-primary`.
- Surfaces: `bg-background-primary-default`, `-secondary-default`, page
  `bg-background-full`.
- Borders: `border-border-button-default`, hairlines `border-separator-border`.
- Charts: `chart-1 … chart-9`; CTAs and selection: `accent-50 … accent-950`.

Dark mode flips tokens through `.dark` on `<html>`.

## Typography and spacing

Composite type utilities only (`text-title-2-medium`, `text-body-regular`,
`text-caption-1-regular`…). Spacing follows Tailwind's scale with flex/grid
`gap`; cards use `rounded-3xl`, controls `rounded-md`–`rounded-xl`, pills
`rounded-full`. Merge classes with `cx()`.

## Layout rules

- One shell (`AppShell`): fixed sidebar (collapsible), 64px header, breadcrumb,
  content capped at `max-w-7xl`, consistent page padding (`p-4 sm:p-6 lg:p-8`).
- Pages stack sections with `flex flex-col gap-6`.
- Tables, forms and charts use the shared patterns so alignment and states match
  across modules.
- Do not put every element in a card; use cards for grouped surfaces.
- Icons come from `@remixicon/react` as component references.
- Focus is always visible: `focus-visible:ring-2 focus-visible:ring-border-focus-ring`.

## Accessibility

Keyboard reachable, labelled controls, `aria-current` for navigation, visible
focus, sufficient contrast from tokens, no color-only status (badge text is
always present).
