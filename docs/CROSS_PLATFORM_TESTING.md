# Cross-Platform Testing

Test strategy, commands and current evidence. A result is only listed as PASS
when the command was actually run in this environment.

## 1. Frontend (web)

```bash
yarn install --immutable
yarn workspace web typecheck
yarn workspace web test
yarn workspace web build
```

| Check | Status | Evidence |
|---|---|---|
| Immutable install | PASS | Yarn 4.10.3, lockfile up to date |
| Typecheck | PASS | `tsc --noEmit`, no errors |
| Unit tests | PASS | 16/16 (`node --test`) |
| Production build | PASS | Next.js 16.5.1, all routes compiled |

## 2. Shared platform package

```bash
yarn workspace @workspace/platform test
# or: cd packages/platform && node --test "src/**/*.test.mts"
```

| Check | Status | Evidence |
|---|---|---|
| Deep-link security tests | PASS | 5/5 |

## 3. Backend (Rust)

```bash
cd backend
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
python ../scripts/api_inventory.py
cargo test --workspace
```

Requires `DATABASE_URL` (PostgreSQL) for the `#[sqlx::test]` integration
suites and the usual `JWT_SECRET`, `INTERNAL_SERVICE_TOKEN`, `HRMS_SECRET_KEY`,
`PLATFORM_TENANT_SLUG` variables.

| Check | Status | Evidence |
|---|---|---|
| `cargo fmt --check` | PASS | Clean |
| Clippy `-D warnings` | PASS | Clean |
| OpenAPI drift | PASS | 25 services, 583 operations, no drift |
| Test suite | PASS (one flake) | Full workspace run: one SAML test failed under parallel env-var load, then the complete auth suite passed 38/38 and the isolated test passed. |

## 4. Link validation

```bash
node scripts/check-links.mjs
node scripts/check-links.mjs --external-only
```

| Check | Status | Evidence |
|---|---|---|
| Internal links | PASS | 92 routes, 137 references, no broken links |
| External links | PASS | 0 eligible URLs (1 localhost placeholder excluded) |
| Invalid internal fixture | PASS | Detected `/route-that-does-not-exist` and `./missing.md`, exit 1 |
| Invalid external fixture | PASS | Detected dead domain, exit 1 |
| Fixtures removed | PASS | Real repo passes afterwards |

## 5. Native shell (Windows)

| Check | Status | Evidence |
|---|---|---|
| `cargo check` (shell) | PASS | Windows x64 |
| Static export | PASS | Every route prerendered into `apps/native/dist` |
| Debug launch | PASS | Window "MyHRMS" stays alive (debug builds load `devUrl`) |
| Release launch + UI render | PASS | Release EXE shows the embedded MyHRMS login screen in a native window |
| Windows installers | PASS | `MyHRMS_0.1.0_x64-setup.exe` (NSIS) and `MyHRMS_0.1.0_x64_en-US.msi` (WiX) built |
| Installer installation test | PASS | MSI silently installed (exit 0) into `C:\Program Files\MyHRMS`, the installed app launched and rendered the HRMS UI, then uninstalled cleanly (exit 0) |

### Android (Windows host, Android SDK + NDK 28.2 + JDK 25)

| Check | Status | Evidence |
|---|---|---|
| Project generation (`tauri android init`) | PASS | Gradle project generated |
| Rust cross-compile (aarch64/armv7/i686/x86_64) | PASS | Fixed desktop-only window APIs |
| Debug APK | PASS | `app-universal-debug.apk` produced by Gradle |
| Release APK + AAB | PASS | `app-universal-release-unsigned.apk`, `app-universal-release.aab` |
| Emulator install | PASS | `adb install` on `everlife_test` (Android WebView 124) |
| App launch + login | PASS | Signed in to tenant `e2elocal` against the real gateway (via `adb reverse`), dashboard rendered |
| Module navigation | PASS | Employees page loads real data; drawer lists all areas |
| Responsive mobile layout | PASS | Bottom navigation and card layout render |
| Safe-area handling | FIXED | Header, login card and bottom bar respect system insets |
| Drawer/nav overlap | FIXED | Floating nav hidden while the drawer is open (verified on emulator and in a 393x851 touch viewport) |
| Hardware back button | LIMITATION | Back exits the app instead of closing the drawer or walking history; requires a mobile back-button plugin |
| Session restore after force-stop | **FAIL** | Returns to login: `keyring` has no Android Keystore backend, so the session is not persisted; a mobile secure-storage plugin is required |
| Push notifications | NOT IMPLEMENTED | Requires FCM credentials and a push transport |

Two deployment notes from the emulator run:

- The gateway's `CORS_ORIGINS` must include the shell origin
  (`http://tauri.localhost`, and `https://tauri.localhost` when
  `useHttpsScheme` is enabled). Without it every API call fails CORS.
- For local testing, `adb reverse tcp:8080 tcp:8080` lets the device reach the
  host gateway; the APK must be built with `NEXT_PUBLIC_API_BASE_URL` set.

## 6. Web E2E (Playwright)

Runs in CI (`ci.yml` → `e2e`) against the real backend and a production web
build: **PASS** on the final commit. The suite drives a real browser through
hire → apply for leave → approve → balance update. It is configured with one
CI-only retry because the flow depends on animations and portaled popovers;
every deterministic failure found was fixed in code or in the test
(react-aria selectors, date popover dismissal, listbox exit timing, toast
interception, approvals row readiness, sign-out URL assertion).

## 7. Platform matrix

| Platform | Automated coverage |
|---|---|
| Web | typecheck, unit, build, Playwright (CI) |
| PWA | manifest, service worker and offline page built; installation/offline behavior not verified on a deployed HTTPS host |
| Windows | cargo check, release bundle, launch |
| Linux | CI `cargo check` + release bundle on ubuntu |
| macOS | CI `cargo check` + release bundle on macOS; runtime not available locally |
| Android | debug APK built; AAB pending; emulator/device install not run |
| iOS | requires macOS/Xcode; see IOS_BUILD.md |

## 8. Regression rules

Every change runs the checks relevant to its area (see `AGENTS.md`). Native
changes additionally require the shell `cargo check`, and routing changes
require `node scripts/check-links.mjs`.
