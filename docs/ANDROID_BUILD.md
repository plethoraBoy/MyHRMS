# Android Build

## Prerequisites

- JDK 17 or newer (`JAVA_HOME` set; Android Studio's bundled JBR works)
- Android SDK (`ANDROID_HOME`, with platform-tools, build-tools, platforms)
- Android NDK (`NDK_HOME`, or `ndkVersion` in the generated Gradle config)
- Rust Android targets:
  ```bash
  rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
  ```
- Node 24 + Corepack

## Initialize

```bash
corepack enable
yarn install --immutable
node scripts/build-native.mjs

cd apps/native
yarn tauri android init
```

This generates the Gradle project under `apps/native/src-tauri/gen/android`
(gitignored). The application id is `com.myhrms.app` (see
`tauri.conf.json`).

## Build

```bash
# Debug APK (emulator/device)
yarn tauri android build --debug --apk

# Release APK + AAB
yarn tauri android build --apk --aab
```

Targets are selected by the Tauri CLI; ARM64 (`aarch64`) is the primary
device target, x86_64 covers emulators, and ARM32 is built only where useful.

## Outputs

| Artifact | Path |
|---|---|
| APK | `apps/native/src-tauri/gen/android/app/build/outputs/apk/**/*.apk` |
| AAB | `apps/native/src-tauri/gen/android/app/build/outputs/bundle/**/*.aab` |

Copy them to `dist/android/`.

## Signing

Generate a keystore once and keep it outside the repository:

```bash
keytool -genkeypair -v -keystore myhrms-release.jks -alias myhrms \
  -keyalg RSA -keysize 2048 -validity 10000
```

Provide it to the build through `TAURI_ANDROID_KEYSTORE_PATH`,
`TAURI_ANDROID_KEYSTORE_PASSWORD`, `TAURI_ANDROID_KEY_ALIAS` and
`TAURI_ANDROID_KEY_PASSWORD` (CI secrets; never committed).

## Permissions and security

- The shell requests only what it uses: network access for the API, the
  document picker for file uploads, and notification permission at runtime
  when the user enables notifications.
- No contacts, location, microphone or broad storage permissions.
- No database is embedded; the app only calls the HTTPS gateway.
- Secrets use Android Keystore-backed storage.

## Testing

- Install on an emulator or device: `adb install -r app-debug.apk`
- Verify: launch, login, navigation, back button, session restore after
  backgrounding, file attachment, notification permission prompt.

## Status

### Verified (Windows host, 2026-12-22)

Environment: Android SDK, NDK `28.2.13676358`, JDK 25 (Android Studio JBR),
Rust Android targets (`aarch64`, `armv7`, `i686`, `x86_64`).

| Check | Result |
|---|---|
| `tauri android init` | PASS |
| Rust cross-compile | PASS |
| Debug APK | PASS (`app-universal-debug.apk`) |
| Release APK + AAB | PASS (unsigned: `app-universal-release-unsigned.apk`, `app-universal-release.aab`) |
| Emulator install (`everlife_test`) | PASS |
| Launch + login against the gateway | PASS |
| Dashboard / Employees rendering | PASS |
| Drawer navigation and overlap fixes | PASS |
| Session restore after restart | FAIL (no Android Keystore backend yet) |

### Deployment requirements

- Build with `NEXT_PUBLIC_API_BASE_URL` set to the reachable gateway URL
  (`10.0.2.2:8080` on an emulator without port forwarding, or `localhost:8080`
  with `adb reverse tcp:8080 tcp:8080`).
- The gateway `CORS_ORIGINS` must include the shell origin
  (`http://tauri.localhost`, or `https://tauri.localhost` when
  `useHttpsScheme` is enabled).
- Release distribution requires a signing keystore (CI secrets; never
  committed).

On machines without the SDK/NDK/JDK the build is BLOCKED, and the missing tool
is reported rather than faking an APK.
