-- Platform settings (control plane). Values are non-secret configuration;
-- credentials stay in deployment environment variables.
CREATE TABLE IF NOT EXISTS shared.platform_settings (
    key         text PRIMARY KEY,
    value       text NOT NULL DEFAULT '',
    updated_by  uuid,
    updated_at  timestamptz NOT NULL DEFAULT now()
);
