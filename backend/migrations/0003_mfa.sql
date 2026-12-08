ALTER TABLE auth.users
    ADD COLUMN mfa_secret text,
    ADD COLUMN mfa_enabled boolean NOT NULL DEFAULT false,
    ADD COLUMN mfa_recovery_codes text[] NOT NULL DEFAULT '{}';
