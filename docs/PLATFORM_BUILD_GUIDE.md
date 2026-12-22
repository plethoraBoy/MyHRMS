# Platform Build Guide

How to build MyHRMS for every supported platform. Per-platform detail lives in
the dedicated documents linked below.

## Common structure

```
apps/web                 Next.js 16 web app (web + static export source)
apps/native              Tauri 2 shell (desktop + mobile)
  src-tauri              Rust shell, capabilities, icons, config
  dist                   static export consumed by the shell (generated)
packages/platform        shared platform adapters (web/desktop/mobile)
scripts/build-native.mjs native static-export build
```

## Toolchain versions

| Tool | Version |
|---|---|
| Node.js | 24 (CI pins 24) |
| Yarn | 4.10.3 (Corepack) |
| Rust | stable, edition 2021 for the shell; backend uses edition 2024 |
| Tauri | 2.13 |
| Next.js | 16.5.1 |
| JDK (Android) | 17+ |
| Android SDK/NDK | compile SDK 35/36, NDK as required by Tauri 2 |
| Xcode (iOS/macOS) | 16+ on macOS |

## First-time setup

```bash
corepack enable
yarn install --immutable
cd backend && cargo build --workspace && cd ..
```

## Web

```bash
yarn workspace web build
yarn workspace web start          # production server, default :3000
```

Environment: `NEXT_PUBLIC_API_BASE_URL` (gateway URL). On localhost the app
calls `http://localhost:8080` directly.

## Native static bundle (all platforms)

```bash
node scripts/build-native.mjs
```

- Sets `NEXT_BUILD_TARGET=native` and `NEXT_PUBLIC_APP_TARGET=native`.
- Moves the four path-param route folders aside, exports, restores.
- Copies `apps/web/out` to `apps/native/dist`.
- Set `NEXT_PUBLIC_API_BASE_URL` for anything that is not local development; a
  production native build without it fails at startup by design, and
  `build-native.mjs` refuses to produce such a bundle.
- The gateway's `CORS_ORIGINS` must include the shell origin
  (`http://tauri.localhost`, plus `https://tauri.localhost` if
  `useHttpsScheme` is enabled; `tauri://localhost` on macOS/Linux), otherwise
  every API call from the native shell fails CORS.

## Desktop

| Platform | Document | Output |
|---|---|---|
| Windows | [WINDOWS_BUILD.md](WINDOWS_BUILD.md) | NSIS `.exe`, WiX `.msi` |
| Linux | [LINUX_BUILD.md](LINUX_BUILD.md) | AppImage, `.deb`, `.rpm` |
| macOS | [MACOS_BUILD.md](MACOS_BUILD.md) | `.app`, `.dmg` |

```bash
node scripts/build-native.mjs
cd apps/native
yarn tauri build
```

Artifacts: `apps/native/src-tauri/target/release/bundle/<platform>/`.

## Mobile

| Platform | Document | Output |
|---|---|---|
| Android | [ANDROID_BUILD.md](ANDROID_BUILD.md) | APK, AAB |
| iOS | [IOS_BUILD.md](IOS_BUILD.md) | IPA / TestFlight |

```bash
cd apps/native
yarn tauri android init && yarn tauri android build
yarn tauri ios init && yarn tauri ios build
```

## Release

See [RELEASE_GUIDE.md](RELEASE_GUIDE.md) and
[APP_STORE_RELEASE.md](APP_STORE_RELEASE.md). Desktop bundles are produced by
`.github/workflows/desktop-release.yml` on a `v*` tag.

## Verification status

Evidence is recorded in [CROSS_PLATFORM_TESTING.md](CROSS_PLATFORM_TESTING.md).
Only what was actually built and run is marked PASS.

| Platform | Build | Install | Runtime | Where verified |
|---|---|---|---|---|
| Web | PASS | N/A | PASS | Local + GitHub CI (Playwright) |
| PWA | PASS (manifest, SW, offline page) | NOT VERIFIED | NOT VERIFIED | Local build; needs HTTPS deployment |
| Windows desktop | PASS (NSIS + MSI) | PASS | PASS | Local Windows machine |
| Linux desktop | CI native check PASS; bundles via release workflow | NOT VERIFIED | NOT VERIFIED | Needs Linux runner |
| macOS desktop | CI native check PASS; bundles via release workflow | NOT VERIFIED | NOT VERIFIED | Needs Apple hardware |
| Android | PASS (debug APK, release AAB) | PASS (emulator) | PASS (login/dashboard) | Local Windows + emulator |
| iOS | BLOCKED | BLOCKED | BLOCKED | Needs macOS + Xcode + signing |

## What can be built where

| Host machine | Windows | Linux | macOS | Android | iOS | Web |
|---|---|---|---|---|---|---|
| Windows | ✅ | ❌ (CI) | ❌ | ✅ (SDK/JDK) | ❌ | ✅ |
| Linux | ❌ | ✅ | ❌ | ✅ | ❌ | ✅ |
| macOS | ❌ | ❌ | ✅ | ✅ | ✅ | ✅ |

Cross-compiling desktop bundles is not supported by the Tauri bundlers; each
platform is built on its own runner in CI.

## Troubleshooting

- `yarn install --immutable` fails with `YN0028`: the lockfile is stale. Run
  `yarn install`, review the lockfile diff, commit it.
- `next build` fails on a dynamic route with `output: export`: use
  `scripts/build-native.mjs` instead of a raw export build.
- Tauri build cannot find the frontend: run the native bundle step first; the
  shell embeds `apps/native/dist` at compile time.
- Linux Tauri build fails: install `libwebkit2gtk-4.1-dev`,
  `libayatana-appindicator3-dev`, `librsvg2-dev`, `patchelf`.
- Android build fails: verify `JAVA_HOME`, `ANDROID_HOME`, `NDK_HOME` and that
  the Rust Android targets are installed (`rustup target add aarch64-linux-android`).
- Debug desktop binary opens `localhost:3000`: that is Tauri's `devUrl`. Use a
  release build (`tauri build`) to verify the embedded bundle.
