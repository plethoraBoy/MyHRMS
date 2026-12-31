# Microsoft Entra + Authenticator passwordless (web sign-in)

This enables **"Continue with Microsoft"** on both the tenant sign-in (`/login`)
and the platform operator sign-in (`/platform/login`). The passwordless step
(number match / phone sign-in) is enforced by **Microsoft Entra ID** and
approved in the **Microsoft Authenticator** app; MyHRMS acts as an OpenID Connect
(OIDC) relying party using the existing SSO flow.

> Licensing: the Authenticator app, Entra ID Free app registration/OIDC SSO, and
> Authenticator passwordless phone sign-in are available on the Entra ID Free
> tier (Entra ID P1 is only needed for Conditional Access / advanced policy
> enforcement). Confirm licensing in your own tenant.

## What you get

- User enters workspace + clicks **Continue with Microsoft**.
- Browser redirects to Microsoft sign-in for your Entra tenant.
- User approves with Microsoft Authenticator passwordless (number match / phone
  sign-in) or other Entra-allowed method.
- MyHRMS verifies the signed ID token, links it to an existing HRMS account (by
  stable Entra object/tenant id, then by verified email) and creates a normal
  MyHRMS session.

Notes:
- This is **IdP passwordless** (Entra/Authenticator). It is different from the
  in-app TOTP "Authenticator code" field on the password form.
- Platform sign-in shows SSO, but platform admins are **never auto-provisioned**;
  the platform operator account must already exist and be linked.

## 1) Create the Entra app registration (admin)

1. Open the Microsoft Entra admin center → **App registrations** → **New registration**.
2. Name: `MyHRMS` (any). Supported account type: **Accounts in this organizational
   directory only** (single tenant) for one-company use.
3. Redirect URI (platform **Web**): add the **backend** callback (this is the
   gateway/auth callback, not the frontend page):
   - Local: `http://localhost:8080/api/v1/auth/sso/callback`
   - Production: `https://<api-host>/api/v1/auth/sso/callback`
4. After creation copy:
   - **Directory (tenant) ID**
   - **Application (client) ID**
5. **Certificates & secrets** → **New client secret** → copy the secret **Value**
   once. Store it only in `.env` (git-ignored). Never commit or paste it into chat.
6. **Authentication**: ensure the Web redirect URI above is present. (The frontend
   `/sso/callback` page is where MyHRMS sends the browser *after* login; it is not
   an Entra redirect URI.)
7. **Token configuration** → **Add optional claim** → ID token → `email` (and
   ensure users have an email/UPN). This helps account linking.
8. **API permissions** → add Microsoft Graph delegated `openid`, `email`,
   `profile`, `User.Read` → **Grant admin consent**.
9. **Enterprise applications** → your app → **Users and groups** → assign the
   users/groups allowed to sign in (or allow all users per your policy).

## 2) Enable Authenticator passwordless (admin)

1. Entra admin center → **Protection / Authentication methods** → **Policies** →
   **Microsoft Authenticator**.
2. Enable for the target users/groups.
3. **Configure** → Authentication mode / allow **Passwordless** (number matching is
   the default experience). Save.
4. Each user registers Microsoft Authenticator and enables **phone sign-in**
   (Authenticator app → account → Enable phone sign-in), or registers at
   `https://aka.ms/mysecurityinfo`.

## 3) Configure MyHRMS (.env)

Add to the repo root `.env` (see `.env.example` for the full block). Do not
commit real values.

```env
SSO_ENABLED=1
SSO_DISPLAY_NAME=Microsoft
SSO_ISSUER_URL=https://login.microsoftonline.com/<DIRECTORY_TENANT_ID>/v2.0
SSO_CLIENT_ID=<APPLICATION_CLIENT_ID>
SSO_CLIENT_SECRET=<CLIENT_SECRET_VALUE>
SSO_REDIRECT_URI=http://localhost:8080/api/v1/auth/sso/callback
SSO_FRONTEND_CALLBACK=http://localhost:3000/sso/callback
SSO_DEFAULT_ROLE=employee
SSO_AUTO_PROVISION=1
# Single-tenant/pinned issuer only. Required for many Entra tenants that do not
# emit a standard verified `email` claim (they send UPN/xms_edov instead).
# NEVER set this for /common or /organizations multi-tenant issuers.
SSO_TRUST_EMAIL=1
```

Production: use `https://` API/app hosts for the two callback URLs and keep the
issuer pinned to your tenant (`/organizations` or `/common` are not compatible
with `SSO_TRUST_EMAIL=1`).

## 4) Apply and verify

- Docker Compose reads `.env` directly. Restart the auth service to pick up new
  env values (do not recreate unrelated services): `docker compose up -d auth`.
- Local `scripts/dev-backend.ps1` forwards the `SSO_*` variables (after this
  change); restart the local auth process if you run backends outside Docker.
- Confirm config is exposed: `GET /api/v1/auth/sso/config` returns
  `{"enabled":true,"display_name":"Microsoft"}`.
- Open `/login` or `/platform/login`, enter the workspace, click
  **Continue with Microsoft**, and complete the Authenticator prompt.

## Troubleshooting / security notes

- **"SSO is not configured" / button hidden**: `SSO_ENABLED=1` and all required
  SSO_* values must be set; restart auth.
- **403 after Microsoft sign-in**: the IdP identity could not be linked. For
  Entra single-tenant, set `SSO_TRUST_EMAIL=1` (pinned issuer only) or ensure the
  token carries a verified `email` / `xms_edov` claim; confirm the HRMS user
  exists with the same email and is active. Platform admins must already exist.
- **Unknown user refused**: set `SSO_AUTO_PROVISION=1` (tenant users) or create
  the user first. Platform admins are never auto-provisioned.
- **Redirect URI mismatch**: the Entra Web redirect URI must exactly match
  `SSO_REDIRECT_URI` (backend/gateway callback).
- **Secrets**: keep `SSO_CLIENT_SECRET` in `.env`/secret manager only; rotate if exposed.
