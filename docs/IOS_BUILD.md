# iOS Build

## Prerequisites

- macOS with Xcode 16+ and Command Line Tools
- Apple Developer account (for device builds, TestFlight, App Store)
- Rust targets:
  ```bash
  rustup target add aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios
  ```
- CocoaPods (when the generated project uses pods)
- Node 24 + Corepack

## Initialize

```bash
corepack enable
yarn install --immutable
node scripts/build-native.mjs

cd apps/native
yarn tauri ios init
```

The Xcode project is generated under `apps/native/src-tauri/gen/apple`
(gitignored).

## Build

```bash
# Simulator (no signing required)
yarn tauri ios build --debug --target aarch64-sim

# Device / TestFlight / App Store archive (signing required)
yarn tauri ios build
```

## Signing

Configure in Xcode or through CI secrets:

| Item | Value |
|---|---|
| Bundle identifier | `com.myhrms.app` |
| Team | Apple Developer Team ID |
| Signing | Apple Development / Distribution certificate + provisioning profile |
| Capabilities | Push notifications (APNs), Associated Domains for universal links |
| Privacy strings | Camera/photo library/file access descriptions as features require |

Secrets: `IOS_CERTIFICATE`, `IOS_PROVISIONING_PROFILE`, team id and password.
Never commit certificates or profiles.

## Outputs

| Artifact | Path |
|---|---|
| `.app` (simulator/device) | Derived data from the Tauri/Xcode build |
| `.ipa` | Xcode archive → export |

Copy the IPA to `dist/ios/`.

## Testing

- Simulator: install, launch, login, navigation, secure storage, deep links.
- Device: permissions, Face ID/Touch ID, push (requires APNs credentials).

## Status

iOS cannot be built on Windows or Linux. On those hosts, all source and
configuration work is complete, but the build is BLOCKED until a macOS machine
with Xcode and Apple signing credentials is available.
