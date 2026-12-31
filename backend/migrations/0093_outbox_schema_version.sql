-- Explicit event schema version on the transactional outbox (item 11).
-- Existing rows and the column default for new rows are version 1. Since
-- PostgreSQL 11 a NOT NULL column with a constant default is added without
-- rewriting the table; existing rows read as the default (1).
ALTER TABLE shared.outbox_events
    ADD COLUMN IF NOT EXISTS schema_version integer NOT NULL DEFAULT 1;
