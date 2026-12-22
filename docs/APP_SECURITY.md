# Application Security

Security model for the MyHRMS native shells and shared frontend. The Rust
backend remains the authorization authority; a native wrapper never replaces
server-side checks.

## 1. Trust boundaries

| Boundary | Rule |
|---|---|
| UI ↔ backend | The UI is never trusted for authorization. Every request carries the JWT; services enforce permissions and tenant scope. |
| Native shell ↔ webview | The shell exposes only the commands listed in `apps/native/src-tauri/src/lib.rs`. |
| Tenant ↔ tenant | Tenant identity comes from the signed token, never from client input. |
| Platform admin ↔ tenant HR | MyHRMSAdmin is a separate control plane; support access to a tenant uses explicit, expiring grants. |

## 2. Token and session handling

- Access tokens are short-lived; refresh tokens rotate (single-flight in
  `packages/api-client`).
- Web: existing `localStorage` persistence (unchanged behavior).
- Native: session JSON is persisted through `packages/platform` to OS-backed
  secure storage (Windows Credential Manager, macOS Keychain, Linux Secret
  Service, Android Keystore-backed storage, iOS Keychain).
- The browser adapter reports `secure: false`; no code path claims otherwise.
- Tokens never appear in URLs; deep links reject `access_token`,
  `refresh_token`, `token`, `secret` and `password` query keys.
- Logout clears the store; server-side session revocation uses the existing
  `/auth/sessions` endpoints.

## 3. Tauri hardening

- `capabilities/default.json` grants `core:default` only.
- No `shell` plugin, no unrestricted `fs` plugin, no arbitrary command execution.
- `open_external` only accepts `https`, `http` and `mailto` schemes.
- CSP (`tauri.conf.json`): `default-src 'self'`, `object-src 'none'`,
  `frame-src 'none'`, `base-uri 'self'`, `form-action 'self'`.
  `script-src`/`style-src` include `'unsafe-inline'` because the Next.js static
  export emits inline bootstrap scripts and styles; remote script origins are
  still forbidden. `connect-src` allows HTTPS API hosts (the enterprise
  endpoint is customer-configurable) plus localhost for development.
- TLS verification is never disabled. No certificate exceptions.
- No database credentials exist in the native app; it only calls the gateway.

## 4. Secret storage

- Windows Credential Manager / macOS Keychain / Linux Secret Service on desktop.
- Android Keystore-backed storage and iOS Keychain on mobile.
- Key names are validated (non-empty, ≤256 bytes, no control characters) and
  values are capped at 64 KiB.
- If the OS store is unavailable the native command returns an error; the app
  does not fall back to plaintext.

## 5. Deep links

- Only the registered scheme (`myhrms`) or allow-listed HTTPS hosts are
  accepted (`packages/platform/src/deep-links.ts`).
- Userinfo (`user:pass@`), protocol-relative paths and `..` segments are rejected.
- Path allow-list is applied before navigation.
- Authentication callbacks exchange a short-lived code through the API, not a
  token embedded in the link.

## 6. Data handling

- The service worker never caches `/api/*` or `/internal/*` responses.
- React Query caches are in-memory and cleared when the session user changes.
- No sensitive employee data is written to logs. Notification bodies marked
  `sensitive` are replaced on the lock screen.
- Payroll/salary/confidential documents are not persisted for offline use.

## 7. File operations

- File picking/saving goes through the OS dialog (user consent), not arbitrary
  paths from the webview.
- Saved file names are reduced to their basename before writing.
- Uploaded files are read into memory and sent to the backend; the backend
  performs its own validation and authorization.

## 8. Dependency and release security

- Lockfiles are committed and CI installs with `--immutable`.
- CI runs the Rust workspace checks plus the link checker.
- Installers should be code-signed (Windows certificate, Apple Developer ID +
  notarization) before public distribution; unsigned builds are labelled as
  such.
- Never commit signing keys, keystores, provisioning profiles or passwords.

## 9. Known limitations (honest list)

- Biometric unlock is not implemented yet: the shell reports it unavailable
  rather than pretending to authenticate.
- Android session persistence is not implemented: the current secure-storage
  backend has no Android Keystore implementation, so a restart returns to the
  login screen. iOS has the same gap. A Tauri mobile plugin backed by
  EncryptedSharedPreferences/Keystore (Android) and Keychain (iOS) is the
  required next step.
- Push notifications (APNs/FCM) require provider credentials and are not
  configured in this repository.
- CSP allows inline scripts because of Next.js static export; nonce-based CSP
  would require server rendering.
- Service-worker offline support is limited to an offline fallback; there is no
  offline write queue.
