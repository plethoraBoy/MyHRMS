DROP INDEX IF EXISTS outbox_pending_due_idx;
ALTER TABLE shared.outbox_events
    DROP COLUMN IF EXISTS attempts,
    DROP COLUMN IF EXISTS next_attempt_at,
    DROP COLUMN IF EXISTS last_error;
