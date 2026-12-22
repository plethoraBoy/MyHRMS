# Release Guide

## Versioning

The application version is defined in:

| File | Field |
|---|---|
| `apps/native/package.json` | `version` |
| `apps/native/src-tauri/tauri.conf.json` | `version` |
| `apps/native/src-tauri/Cargo.toml` | `[package] version` |
| `apps/web/package.json` | `version` (web product version) |

Semantic versioning (`MAJOR.MINOR.PATCH`). The release workflow refuses a tag
that does not match the app version.

## Release procedure

1. Update the version in the four files above (keep them equal).
2. Update `docs/` changelog/release notes for the feature set.
3. Run the full local validation:
   ```bash
   yarn install --immutable
   yarn workspace web typecheck && yarn workspace web test && yarn workspace web build
   node scripts/check-links.mjs
   cd backend && cargo fmt --all --check && cargo clippy --workspace --all-targets -- -D warnings
   ```
4. Commit: `chore(release): vX.Y.Z`.
5. Tag and push:
   ```bash
   git tag vX.Y.Z
   git push origin main --tags
   ```
6. `.github/workflows/desktop-release.yml` builds Windows, Linux and macOS
   bundles on their native runners and uploads them as artifacts.

## CI workflows

| Workflow | Trigger | Purpose |
|---|---|---|
| `ci.yml` | push/PR | Backend checks and tests, frontend checks, link validation, Playwright E2E |
| `cross-platform-checks.yml` | push/PR | Native shell fmt/Clippy on Windows/Linux/macOS + static export |
| `desktop-release.yml` | `v*` tag / manual | Genuine desktop installers on native runners |
| `android-build.yml` | manual | Debug APK (and signed AAB on request) |
| `ios-build.yml` | manual | iOS simulator build; signed IPA when `IOS_SIGNING_ENABLED` is set |
| `link-audit.yml` | weekly / manual | External URL availability audit |

## Signing secrets

| Secret | Platform | Purpose |
|---|---|---|
| `WINDOWS_CERTIFICATE` / `WINDOWS_CERTIFICATE_PASSWORD` | Windows | Code signing |
| `APPLE_CERTIFICATE` / `APPLE_CERTIFICATE_PASSWORD` | macOS | Developer ID |
| `APPLE_SIGNING_IDENTITY` | macOS | Signing identity |
| `APPLE_ID` / `APPLE_PASSWORD` / `APPLE_TEAM_ID` | macOS | Notarization |
| `TAURI_SIGNING_PRIVATE_KEY` / `..._PASSWORD` | all | Updater signatures |
| `ANDROID_KEYSTORE` / `ANDROID_KEYSTORE_PASSWORD` / `ANDROID_KEY_ALIAS` | Android | APK/AAB signing |
| `IOS_CERTIFICATE` / `IOS_PROVISIONING_PROFILE` | iOS | App Store signing |

Secrets are configured in the GitHub repository settings. Nothing in this list
may be committed.

## Artifact layout

```
dist/
  windows/  MyHRMS-Setup.exe, MyHRMS.msi
  linux/    MyHRMS.AppImage, MyHRMS.deb, MyHRMS.rpm
  macos/    MyHRMS.dmg
  android/  MyHRMS.apk, MyHRMS.aab
  ios/      MyHRMS.ipa
  web/      Next.js deployment/build output
```

Only genuine outputs are copied there. A platform that could not be built in
the current environment is reported as BLOCKED, never replaced with a
placeholder file.

## Rollback

- Web: redeploy the previous build.
- Desktop: ship the previous version; Tauri updater serves the last signed
  release if configured.
- Mobile: staged rollout halt in Play Console / App Store Connect.
- Backend: existing deployment rollback procedure; migrations are additive.
