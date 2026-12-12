-- 0049: OIDC single sign-on. (Numbered after 0048 tenant-profile, which was
-- already applied to live databases; never renumber an applied migration.)
--
-- auth.users.sso_subject links a local account to its identity-provider
-- subject so a later email change at the IdP cannot create a duplicate.
ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS sso_subject text;
CREATE UNIQUE INDEX IF NOT EXISTS users_tenant_sso_subject_idx
    ON auth.users (tenant_id, sso_subject)
    WHERE sso_subject IS NOT NULL;

-- Short-lived, single-use handshake rows. Only hashes are stored: the raw
-- state/code values travel through the browser, so a database leak must not
-- expose a usable value.
CREATE TABLE IF NOT EXISTS auth.sso_states (
    state_hash  text PRIMARY KEY,
    tenant_slug text NOT NULL,
    nonce       text NOT NULL,
    return_to   text,
    expires_at  timestamptz NOT NULL,
    used_at     timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS auth.sso_codes (
    code_hash   text PRIMARY KEY,
    payload     jsonb NOT NULL,
    expires_at  timestamptz NOT NULL,
    used_at     timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now()
);
