-- 0050: idle session expiry.
-- A refresh token still rotates, but it also dies after inactivity: the last
-- successful use is tracked here and the refresh endpoint rejects (and
-- revokes the family of) tokens idle longer than REFRESH_IDLE_HOURS.
ALTER TABLE auth.refresh_tokens
    ADD COLUMN IF NOT EXISTS last_used_at timestamptz NOT NULL DEFAULT now();
