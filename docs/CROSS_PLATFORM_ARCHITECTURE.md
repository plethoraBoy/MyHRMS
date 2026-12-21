# Cross-Platform Architecture

MyHRMS runs as one product on six platforms without forking the application:
the same Next.js/React frontend, the same shared packages, the same API client,
and the same Rust backend and authorization model.

## 1. Existing architecture (audited)

| Layer | Implementation |
|---|---|
| Web frontend | Next.js 16.5.1 App Router in `apps/web`, React 19, mostly client components (`"use client"`), no route handlers, no middleware, no server actions |
| Design system | Daylight (`packages/ui`): Tailwind CSS v4, semantic tokens, dark mode via the `.dark` class |
| Shared domain | `packages/shared` (types, permission codes, formatters) |
| API client | `packages/api-client`: typed gateway client, bearer auth, single-flight refresh-token rotation, request timeout, support-grant headers, TanStack Query hooks |
| Backend | 13 deployable Rust (Axum/Tokio/SQLx) services behind `hrms-gateway`; platform control plane in the organization/auth services |
| Data | PostgreSQL 17 (platform DB + one logical database and role per tenant), Redis 7 |
| Packaging | Yarn 4 workspaces (`apps/*`, `packages/*`) |
| Admin product | MyHRMSAdmin = platform control plane, separate from tenant HR administration |

Facts that drive the cross-platform design:

- The frontend is a client-rendered SPA: data comes from the API with a bearer
  token, not from server components.
- Four routes are dynamic (`[organizationId]`, `[ticketId]`, `[invoiceId]`,
  `[studentId]`); three pages are server redirects (`/users`,
  `/platform/dashboard`, `/platform/organizations/new`).
- The web server is only needed for routing/SSR of shells; all business logic
  is in the Rust services.
- Tenant identity and permissions come from the signed JWT; the UI is never
  the authorization boundary.

## 2. Target architecture

```
                    apps/web (Next.js 16, one source tree)
                   /                                        \
        web / PWA (Node server)                    static export (out/)
        deployed to HTTPS host                            |
        + service worker (offline shell)          apps/native (Tauri 2)
                                                   /            \
                                          desktop webview       mobile webview
                                          Windows / Linux / macOS   Android / iOS
                   \                                        /
                    shared packages: ui, shared, api-client, platform
                                    |
                         HTTPS API gateway (Rust)
                                    |
        auth · organization · people-workforce · communications ·
        finance-payroll · talent-hiring · work-management · school-*
                                    |
                            PostgreSQL · Redis
```

One codebase, two delivery modes:

- **Web/PWA**: the existing Next.js server deployment, unchanged.
- **Native**: `NEXT_BUILD_TARGET=native` produces a fully static export
  embedded in the Tauri 2 shell. No Node runtime ships in the app.

Native clients never connect to a database. They talk only to the HTTPS API
gateway with the same bearer/refresh tokens as the web app.

## 3. Native shell

`apps/native/src-tauri` is a Tauri 2 Rust crate:

- Loads the bundled static export (`apps/native/dist`).
- Provides OS integration through a small, explicit command surface:
  `secure_store_{get,set,delete}`, `device_info`, `notify`, `pick_files`,
  `save_file`, `window_{minimize,toggle_maximize,close,set_fullscreen}`,
  `open_external`, `biometric_{available,authenticate}`.
- Uses the official `dialog`, `notification` and `opener` plugins.
- Capabilities are least privilege: `core:default` only, no shell plugin, no
  unrestricted filesystem plugin.

`packages/platform` is the framework-agnostic adapter layer consumed by the
frontend:

| File | Responsibility |
|---|---|
| `bridge.ts` | Tauri detection + injected native bridge types |
| `platform.ts` | `PlatformAdapter` contract and registry |
| `platform-web.ts` | Browser/PWA adapter (default) |
| `platform-desktop.ts` | Tauri desktop adapter |
| `platform-mobile.ts` | Tauri mobile adapter (share, back button) |
| `secure-storage.ts` | OS-backed secret storage contract + web fallback |
| `notifications.ts` | Notification contract |
| `file-system.ts` | File picker/save contract |
| `deep-links.ts` | Deep-link policy and validation |
| `biometric.ts` | Biometric unlock contract |
| `device-info.ts` | Platform/version detection |
| `connectivity.ts` | Online/offline subscription |

The native shell is detected at runtime; on the web the adapter is the plain
browser implementation, so the existing deployment is unaffected.

## 4. Routing strategy for the static shell

Static export cannot prerender arbitrary identifiers and must not fabricate
route data. The solution:

- Web keeps its path-param routes (`/students/123`) exactly as they are.
- Native links use the equivalent query form (`/students/view?id=123`) through
  `apps/web/src/lib/native-target.ts` (`detailHref`).
- The `/view` pages read the identifier with `useSearchParams` inside a
  Suspense boundary and render the same view component.
- `scripts/build-native.mjs` moves the four path-param route folders aside for
  the native build only, runs the export, and restores them in a `finally`
  block. Nothing is generated with fake ids; the path-param routes simply do
  not exist in the native bundle, and native navigation never targets them.

Direct navigation, refresh, back/forward and deep links work in the shell
because every route exists as a real prerendered `index.html` (with
`trailingSlash: true`) and the Tauri asset protocol serves it.

## 5. Authentication and session security

- The backend remains the sole authority: Argon2id passwords, short-lived
  access tokens, rotating refresh tokens, MFA/recovery codes, lockout.
- The existing single-flight refresh logic in `packages/api-client` is reused.
- Session persistence (`apps/web/src/stores/auth-store.ts`) goes through
  `session-storage.ts`: synchronous `localStorage` on the web (unchanged
  behavior), OS secure storage in the native shell.
- OS secure storage: Windows Credential Manager, macOS Keychain, Linux Secret
  Service, Android Keystore-backed storage, iOS Keychain (via the `keyring`
  crate backends on desktop and the platform backends on mobile).
- The web adapter reports `secure: false`; it never pretends browser storage is
  secure.
- Deep links accept only the registered scheme or allow-listed HTTPS hosts,
  and reject token-bearing query parameters; tokens are never placed in URLs.
- No credentials are logged or embedded.

## 6. Data, offline and caching policy

- The backend is authoritative; stale permissions never authorize actions.
- Service worker caches static assets only. `/api/*` traffic is never cached.
- The offline page is an explicit fallback; no payroll, salary or employee
  data is cached by the service worker.
- React Query keeps only in-memory caches, cleared when the session user
  changes.

## 7. Platform support matrix

| Platform | Packaging | Build environment |
|---|---|---|
| Windows 10/11 | NSIS `.exe`, WiX `.msi` | Local Windows + CI `windows-latest` |
| Linux (Ubuntu/Debian/Fedora) | AppImage, `.deb`, `.rpm` | CI `ubuntu-latest` |
| macOS | `.app`, `.dmg` | CI `macos-latest` (Apple hardware required) |
| Android | APK, AAB | Android SDK/NDK + JDK 17 |
| iOS | IPA / TestFlight | macOS + Xcode + Apple signing |
| Web / PWA | Existing Node deployment + service worker | Any Node 24 host |

Exact build instructions, prerequisites and blockers live in
`docs/PLATFORM_BUILD_GUIDE.md`.

## 8. Explicitly preserved

- All existing HRMS, school and platform-admin modules and routes.
- The Rust services, database schema, migrations and tenant isolation.
- The Daylight design system and both light/dark themes.
- The web deployment: the native export mode is opt-in via environment
  variables and the default `next build` output is unchanged.
