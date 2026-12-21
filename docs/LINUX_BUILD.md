# Linux Build

## Prerequisites (Ubuntu 22.04/24.04, Debian, Fedora)

```bash
sudo apt-get update
sudo apt-get install -y \
  libwebkit2gtk-4.1-dev \
  libayatana-appindicator3-dev \
  librsvg2-dev \
  patchelf \
  build-essential curl wget file libssl-dev libgtk-3-dev libxdo-dev
```

Fedora equivalents: `webkit2gtk4.1-devel`, `libappindicator-gtk3-devel`,
`librsvg2-devel`, `openssl-devel`, `gtk3-devel`, `patchelf`.

Toolchain: Rust stable, Node 24 + Corepack.

## Build

```bash
corepack enable
yarn install --immutable
node scripts/build-native.mjs
cd apps/native
yarn tauri build --bundles appimage,deb,rpm
```

## Outputs

| Artifact | Path |
|---|---|
| AppImage | `apps/native/src-tauri/target/release/bundle/appimage/MyHRMS_<version>_amd64.AppImage` |
| DEB | `apps/native/src-tauri/target/release/bundle/deb/MyHRMS_<version>_amd64.deb` |
| RPM | `apps/native/src-tauri/target/release/bundle/rpm/MyHRMS-<version>-1.x86_64.rpm` |

Copy the artifacts to `dist/linux/`.

## Verification

```bash
chmod +x MyHRMS_*.AppImage
./MyHRMS_*.AppImage
# or
sudo dpkg -i MyHRMS_*.deb && myhrms
```

## Notes

- Secrets use the Secret Service (GNOME Keyring / KWallet) through libsecret.
  Without a running secret service, secure storage fails closed instead of
  writing plaintext credentials.
- CI builds run on `ubuntu-latest`; the release workflow covers this platform.
- Cross-compiling from Windows/macOS is not supported by the bundlers.
