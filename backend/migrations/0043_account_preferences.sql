-- Per-user account profile fields (Settings > Account) and notification
-- channel preferences (Settings > Notifications). Preferences are stored as
-- one validated JSON object per user; delivery senders (email/push/Slack)
-- read this shape when they land.
ALTER TABLE auth.users
    ADD COLUMN job_title text NOT NULL DEFAULT '',
    ADD COLUMN language text NOT NULL DEFAULT 'en',
    ADD COLUMN timezone text NOT NULL DEFAULT 'UTC',
    ADD COLUMN password_changed_at timestamptz;

CREATE TABLE notify.notification_preferences (
    user_id    uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    tenant_id  uuid NOT NULL REFERENCES org.tenants(id),
    preferences jsonb NOT NULL DEFAULT '{}'::jsonb,
    updated_at timestamptz NOT NULL DEFAULT now()
);
