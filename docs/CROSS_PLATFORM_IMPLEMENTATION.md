# Cross-Platform Implementation

What was actually implemented in this repository, and the decisions behind it.

## 1. Shared frontend, two delivery modes

The Next.js app in `apps/web` remains the only UI source. `next.config.ts` adds
an opt-in native mode:

```ts
const isNative = process.env.NEXT_BUILD_TARGET === "native";
// native: output: "export", trailingSlash: true, images.unoptimized
```

The default web build is untouched. `scripts/build-native.mjs` orchestrates
the native export and embeds it in the Tauri shell.

## 2. Platform adapter package (`packages/platform`)

Implemented modules: `platform.ts`, `platform-web.ts`, `platform-desktop.ts`,
`platform-mobile.ts`, `secure-storage.ts`, `notifications.ts`, `file-system.ts`,
`deep-links.ts`, `biometric.ts`, `device-info.ts`, `connectivity.ts`, plus
`bridge.ts` (injected Tauri bridge types and runtime detection).

Design: the package has no framework dependency. The web adapter is the
default; the Tauri shell injects a `NativeBridge` at startup
(`apps/web/src/lib/platform-bootstrap.ts`) and the desktop/mobile adapters map
the same interface onto Rust commands. This keeps the web bundle free of
native code (Tauri APIs are dynamically imported only when running in the
shell).

Unit tests: `packages/platform/src/deep-links.test.mts` (5 tests) cover scheme
validation, host allow-listing, credential smuggling, path allow-listing and
universal links.

## 3. Native shell (`apps/native`)

Tauri 2 Rust crate with:

- `src/main.rs` / `src/lib.rs` (commands and builder)
- `capabilities/default.json` (`core:default` only)
- `tauri.conf.json` (bundle config, CSP, window settings)
- `icons/` (generated from `apps/web/public/icon.svg` for all platforms)
- Windows/macOS/Linux installers, Android/iOS targets

Implemented commands: secure storage (keyring), device info, notifications,
file pick/save dialogs, window controls, open-external, biometric capability
probe.

Plugins: official `dialog`, `notification`, `opener`.

## 4. Session security

`apps/web/src/stores/auth-store.ts` now persists through
`apps/web/src/lib/session-storage.ts`:

- Web: synchronous `localStorage` (behavior unchanged).
- Native: OS secure storage through the platform adapter.
- `(app)/layout.tsx` waits for persist hydration before redirecting, so a
  returning native user is not bounced to `/login`.

## 5. Routing

- Path-param routes stay for the web.
- `detailHref()` switches to `/view?id=` in native builds.
- Four `/view` pages render the existing detail views.
- The native build stashes the path-param folders (restored in `finally`).

## 6. API configuration

`apps/web/src/lib/api-base.ts`:

- Web: existing localhost/tunnel behavior.
- Native: configured URL only; development falls back to localhost, production
  throws a clear error instead of assuming the device is the backend.
- `scripts/build-native.mjs` refuses to build a native bundle without
  `NEXT_PUBLIC_API_BASE_URL`, because such a bundle starts into a fatal error
  page.

## 7. PWA

- `apps/web/public/manifest.webmanifest` (installable, 192/512 icons).
- `apps/web/public/sw.js`: versioned static cache, offline fallback, never
  caches API traffic.
- `apps/web/src/components/pwa-update.tsx`: registration (production web only,
  never in the native shell) and an update prompt.
- `apps/web/src/app/offline/page.tsx`: offline fallback.

## 8. What is intentionally not changed

- The Rust services, gateway, migrations, tenancy and permissions.
- Existing routes, modules and navigation.
- The web deployment output.
- Daylight design tokens and themes.
