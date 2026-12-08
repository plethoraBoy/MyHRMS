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
  components/               app-level pieces (AppShell, LinkButton) that need routing/session
  lib/auth-store.ts         Zustand session (token + user + permissions)
packages/ui/src/components/
  base/                     BoardUI primitives (source-owned)
  application/              BoardUI application blocks (stat cards, ...)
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

## Module rules

- Routes in `app/` stay thin: `export default function Page() { return <EmployeesView />; }`.
- Business logic, module-specific components and form schemas live in
  `modules/<domain>/`.
- Server state goes through `@workspace/api-client/hooks` (TanStack Query); never fetch
  inside presentation components.
- The api client is configured once in `app/providers.tsx` with `configureApiClient`; it
  never imports the Zustand store.
- Permissions: read the session in the module and pass `permissions` into
  `PermissionGate`. Hiding is UX; the Rust service re-checks everything.

## Styling rules

Follow `packages/ui/AGENTS.md`: semantic tokens only (`text-text-primary`,
`bg-background-primary-default`, `border-separator-border`), composite typography
utilities (`text-title-2-medium`), Tailwind spacing scale, `cx()` for merging. No raw
palette classes, no hex values, no `dark:` overrides. Dark mode flips tokens.

## Forms

React Hook Form + Zod resolver in the module; `FormField` for BoardUI Input fields;
controlled BoardUI `Select` / `DatePicker` / `Textarea` through `Controller`. Every
submission handles loading, API error and success states, and mutations with
server-side idempotency send a stable `Idempotency-Key`.

## Verification

```bash
yarn workspace web typecheck
yarn workspace web build
```

Both must pass before a change is considered done. Component tests are planned once a
test runner is configured (`vitest`); Playwright E2E is deferred until the API surface
it drives is covered by backend integration tests.
