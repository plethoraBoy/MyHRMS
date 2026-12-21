# Windows Build

## Prerequisites

- Windows 10/11 x64
- Microsoft Visual Studio Build Tools 2022 with the "Desktop development with
  C++" workload (MSVC + Windows SDK)
- Rust stable (`x86_64-pc-windows-msvc`) and Cargo
- Node.js 24 + Corepack (Yarn 4.10.3)
- WebView2 runtime (preinstalled on Windows 10/11)

## Build

```powershell
corepack enable
yarn install --immutable

# 1. Static frontend bundle embedded in the shell
node scripts/build-native.mjs

# 2. Shell + installers
cd apps/native
yarn tauri build
```

## Outputs

| Artifact | Path |
|---|---|
| Application EXE | `apps/native/src-tauri/target/release/myhrms-native.exe` |
| NSIS installer | `apps/native/src-tauri/target/release/bundle/nsis/MyHRMS_<version>_x64-setup.exe` |
| MSI installer | `apps/native/src-tauri/target/release/bundle/msi/MyHRMS_<version>_x64_en-US.msi` |

Copy the installers to `dist/windows/` for release packaging.

## Signing (optional but required for trusted distribution)

Set a code-signing certificate (EV or OV) for the installer and binary. Tauri
reads `WINDOWS_CERTIFICATE` (base64 PFX) and `WINDOWS_CERTIFICATE_PASSWORD` via
`tauri.conf.json` signing configuration or CI secrets. Never commit the PFX.

Without a certificate, Windows SmartScreen warns on first run; the build is
still valid and unsigned.

## Verification

```powershell
# Launch the release executable
Start-Process apps\native\src-tauri\target\release\myhrms-native.exe
```

The window must show the MyHRMS UI (embedded bundle). A debug build instead
loads `devUrl` (`http://localhost:3000`) and needs `yarn dev` running.

## Notes

- The app data directory is `%APPDATA%\com.myhrms.app`.
- Secrets are stored in Windows Credential Manager under the service name
  `com.myhrms.app`.
- Troubleshooting: `cargo build` errors about `link.exe` mean the MSVC
  environment is not installed; run the build from a VS Developer prompt or
  install the Build Tools workload.
