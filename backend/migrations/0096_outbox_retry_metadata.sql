-- Additive retry metadata for outbox delivery.
-- Backward compatible: defaults keep existing pending rows immediately eligible.
ALTER TABLE shared.outbox_events
    ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN IF NOT EXISTS last_error text;

CREATE INDEX IF NOT EXISTS outbox_pending_due_idx
    ON shared.outbox_events (status, next_attempt_at, created_at);
