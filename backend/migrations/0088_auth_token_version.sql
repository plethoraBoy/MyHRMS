-- Add a monotonic token version for revocation. Bumping this value (and
-- revoking refresh tokens) invalidates future refreshes and marks the
-- credential generation; new access tokens embed the current version.
ALTER TABLE auth.users
    ADD COLUMN IF NOT EXISTS token_version integer NOT NULL DEFAULT 0;
