-- SCIM 2.0 provisioning (auth service, /scim/v2) needs a deprovisioned
-- account state distinct from an administrative suspension: an IdP setting
-- active=false disables the account ('disabled'), while a tenant admin
-- suspends it ('suspended'). Login already refuses every non-active status,
-- so the new value only widens what provisioning may write.
ALTER TABLE auth.users DROP CONSTRAINT IF EXISTS users_status_check;
ALTER TABLE auth.users
    ADD CONSTRAINT users_status_check
    CHECK (status IN ('active', 'suspended', 'disabled'));
