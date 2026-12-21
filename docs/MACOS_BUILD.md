# macOS Build

Requires macOS (Apple hardware) with Xcode Command Line Tools.

## Prerequisites

- macOS 13+, Xcode 16+ (`xcode-select --install`)
- Rust stable with Apple targets
  (`rustup target add aarch64-apple-darwin x86_64-apple-darwin`)
- Node 24 + Corepack

## Build

```bash
corepack enable
yarn install --immutable
node scripts/build-native.mjs
cd apps/native
yarn tauri build --bundles app,dmg
```

Universal binary (Apple Silicon + Intel):

```bash
rustup target add x86_64-apple-darwin aarch64-apple-darwin
yarn tauri build --target universal-apple-darwin
```

## Outputs

| Artifact | Path |
|---|---|
| App bundle | `apps/native/src-tauri/target/release/bundle/macos/MyHRMS.app` |
| DMG | `apps/native/src-tauri/target/release/bundle/dmg/MyHRMS_<version>_<arch>.dmg` |

## Signing and notarization

Unsigned builds run only after the user bypasses Gatekeeper. Distribution
requires an Apple Developer ID Application certificate plus notarization:

- `APPLE_CERTIFICATE` (base64 .p12), `APPLE_CERTIFICATE_PASSWORD`
- `APPLE_SIGNING_IDENTITY`
- `APPLE_ID`, `APPLE_PASSWORD` (app-specific password), `APPLE_TEAM_ID`

These are CI secrets; never commit them. Without them the release workflow
produces unsigned bundles and reports that explicitly.

## Notes

- Secrets use the macOS Keychain via the `keyring` crate.
- This platform cannot be built on Windows or Linux; `desktop-release.yml`
  builds it on `macos-latest`.
