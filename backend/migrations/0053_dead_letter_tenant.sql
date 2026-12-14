-- Tenant-scope dead letters so replay is tenant-authorized: previously a
-- notification manager in one tenant could replay another tenant's failed
-- events in shared-database deployments. Backfills from the outbox event;
-- rows whose event no longer exists stay NULL and are not replayable by
-- tenant users (kept for audit).

ALTER TABLE notify.dead_letters
    ADD COLUMN IF NOT EXISTS tenant_id uuid;

UPDATE notify.dead_letters d
SET tenant_id = o.tenant_id
FROM shared.outbox_events o
WHERE o.id = d.event_id AND d.tenant_id IS NULL;

CREATE INDEX IF NOT EXISTS dead_letters_tenant_idx ON notify.dead_letters (tenant_id);
