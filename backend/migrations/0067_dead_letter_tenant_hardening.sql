-- Dead-letter tenant scoping hardening (audit finding: 0053 added
-- notify.dead_letters.tenant_id as nullable with no FK).
--
-- 1. Backfill from the outbox for rows still linked to an event.
-- 2. Add a NOT VALID FK so new rows are checked without scanning old ones
--    (orphaned rows from deleted tenants must not block startup).
-- 3. Set NOT NULL only when the backfill left no NULLs behind. Rows whose
--    outbox event is gone cannot be attributed to a tenant and stay NULL;
--    they are unreplayable by design (replay is tenant-scoped).

UPDATE notify.dead_letters d
SET tenant_id = o.tenant_id
FROM shared.outbox_events o
WHERE d.tenant_id IS NULL AND o.id = d.event_id;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM notify.dead_letters WHERE tenant_id IS NULL) THEN
        ALTER TABLE notify.dead_letters ALTER COLUMN tenant_id SET NOT NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'dead_letters_tenant_id_fkey'
    ) THEN
        ALTER TABLE notify.dead_letters
            ADD CONSTRAINT dead_letters_tenant_id_fkey
            FOREIGN KEY (tenant_id) REFERENCES org.tenants (id) ON DELETE CASCADE
            NOT VALID;
    END IF;
END $$;
