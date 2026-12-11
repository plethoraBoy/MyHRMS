# Frontend architecture

One BoardUI design system, one shared component source of truth, thin domain modules.

## Workspace map

| Package | Owns | Must not contain |
|---|---|---|
| `apps/web` | routes, domain modules, session store, app shell | duplicated UI primitives |
| `packages/ui` | BoardUI components, HRMS patterns, tokens, styles | API calls, business rules |
| `packages/shared` | domain types, permission codes, formatting helpers | React, components |
| `packages/api-client` | typed gateway client, TanStack Query hooks | React components, the session store |

```
apps/web/src/
  app/                      routes only: each page renders one module view
  modules/<domain>/components/
  modules/platform/components/views/   one file per platform page view
  components/               app-level pieces (AppShell, LinkButton) that need routing/session
  lib/navigation/           nav items, route guards, breadcrumb titles
  stores/auth-store.ts      Zustand session (token + user + permissions)
packages/ui/src/components/
  base/                     BoardUI primitives (source-owned)
  application/              BoardUI application blocks (stat cards, charts, ...)
  patterns/                 HRMS-wide compositions (see below)
packages/ui/src/styles/     theme tokens, typography, globals
```

## Where does a new component go?

1. **BoardUI already has it** → install it: `yarn dlx boardui@latest add <name> --yes` from
   `packages/ui`, then use it. Never rebuild a BoardUI primitive.
2. **Reused by 2+ modules and business-agnostic** → `packages/ui/src/components/patterns/`.
3. **Used by one domain** → `apps/web/src/modules/<domain>/components/`.
4. **Needs routing or the session store** → `apps/web/src/components/`.
5. **Pure data/helpers** → `packages/shared`.
6. **Endpoints/query hooks** → `packages/api-client`.

A component becomes shared when it provides genuinely reusable behaviour, not just
because two files render a `<div>`.

## Shared patterns (packages/ui)

| Component | Purpose |
|---|---|
| `PageHeader` | title, description, eyebrow, actions |
| `SectionCard` | standard titled surface with header/action/footer |
| `EmptyState` / `ErrorState` | consistent empty and failure states |
| `StatusBadge` | one status pill; modules map their statuses to a tone |
| `DataTable` | typed columns, server-driven rows, loading/error/empty, toolbar/footer slots |
| `FormField` | React Hook Form + BoardUI Input (label, hint, error wiring) |
| `PermissionGate` / `AccessDenied` | UI visibility only — the API enforces authorization |

## Analytics and charts

| Layer | Location | Owns |
|---|---|---|
| Chart library | `packages/ui/src/components/application/charts/` | 18 reusable chart components, `ChartCard` + states/controls, formatters, colors, calculations, export hooks |
| Analytics module | `apps/web/src/modules/analytics/` | pure aggregation of API data, permission-gated dashboard sections, drill-down panels |

The chart library is presentation only: it receives typed data and never calls the
API. Aggregation lives in `modules/analytics/lib/aggregate.ts` (unit-tested with
`node --test`), while data comes from `@workspace/api-client` hooks. Every chart goes
through `ChartCard`, which owns the surface, header and loading/empty/error states.
Colors are the `chart-1 … chart-9` semantic tokens, so light and dark themes need no
per-chart overrides. Workforce totals come from the employee service's
`GET /api/v1/employees/analytics`; the other modules aggregate their scoped list
endpoints.

## Module rules

- Routes in `app/` stay thin: `export default function Page() { return <EmployeesView />; }`.
- Business logic, module-specific components and form schemas live in
  `modules/<domain>/`.
- A module that grows past a couple of screens splits into focused files
  (`platform/components/views/` is the example) instead of one giant view.
- Server state goes through `@workspace/api-client/hooks` (TanStack Query); never fetch
  inside presentation components.
- The api client is configured once in `app/providers.tsx` with `configureApiClient`; it
  never imports the Zustand store.
- Permissions: read the session in the module and pass `permissions` into
  `PermissionGate`. Hiding is UX; the Rust service re-checks everything.

## Naming conventions

| Kind | Convention | Example |
|---|---|---|
| Component files | kebab-case, exported PascalCase | `employees-view.tsx` → `EmployeesView` |
| Feature folders | kebab-case | `modules/service-access/` |
| Hooks | camelCase with `use` | `usePlatformOrganizations` |
| Utilities | camelCase | `toastApiError` |
| Constants | UPPER_SNAKE_CASE | `NAV_SECTIONS`, `DB_TONE` |
| Types | descriptive PascalCase | `SessionUser`, `InvoiceRow` |

User-visible terminology is canonical: **Organization** (not Organisation),
**Employee** (not Staff), **Subscription Plan** (not Plan/Subscription mixed),
**Module** (not Application), **Service Desk**. Data fields from the API keep
their existing names (`organisation` in platform rows) even when the label is
"Organization".

## Styling rules

Follow `packages/ui/AGENTS.md`: semantic tokens only (`text-text-primary`,
`bg-background-primary-default`, `border-separator-border`), composite typography
utilities (`text-title-2-medium`), Tailwind spacing scale, `cx()` for merging. No raw
palette classes, no hex values, no `dark:` overrides. Dark mode flips tokens.

## Notifications

One centralized toast system: `<Toaster />` (top-right) renders cards from
`packages/ui/src/components/base/toast/toast.tsx`. Use the semantic helpers, never the
bare `toast()`:

- `toast.success(...)` — green, default 3s ("Employee created successfully.")
- `toast.error(...)` — red, default 6s
- `toast.warning(...)` — amber, default 5s
- `toast.info(...)`; `toast.loading(...)` — violet, stays until updated
- `toast.update(id, { status: "success" })` turns a loading toast into success.

Destructive actions use the shared `ConfirmDialog` (`apps/web/src/components/confirm-dialog.tsx`),
not `window.confirm`.

## Forms

React Hook Form + Zod resolver in the module; `FormField` for BoardUI Input fields;
controlled BoardUI `Select` / `DatePicker` / `Textarea` through `Controller`. Every
submission handles loading, API error and success states, and mutations with
server-side idempotency send a stable `Idempotency-Key`.

## Verification

```bash
yarn workspace web test      # node --test over aggregation and chart math
yarn workspace web typecheck
yarn workspace web build
yarn workspace web test:e2e  # Playwright against the running stack (needs credentials)
```

The three static gates must pass before a change is considered done. The E2E spec
runs against a live stack.
