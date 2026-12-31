-- Rollback for 0093_outbox_schema_version.sql (manual, outside sqlx sequence).
ALTER TABLE shared.outbox_events DROP COLUMN IF EXISTS schema_version;
