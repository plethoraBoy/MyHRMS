-- Notification service schema. Owns its data; reads the shared outbox only
-- as an event stream (status/published markers are event-bus metadata).

CREATE SCHEMA IF NOT EXISTS notify;

CREATE TABLE notify.notifications (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    uuid NOT NULL,
    recipient_id uuid NOT NULL,           -- auth user id, supplied by the event owner
    event_id     uuid,                   -- source outbox event (idempotency)
    category     text NOT NULL,
    title        text NOT NULL,
    body         text NOT NULL,
    entity_type  text,
    entity_id    uuid,
    read_at      timestamptz,
    created_at   timestamptz NOT NULL DEFAULT now()
);

-- At-least-once delivery: a redelivered event must not duplicate a notification.
CREATE UNIQUE INDEX notifications_event_recipient_idx
    ON notify.notifications (event_id, recipient_id)
    WHERE event_id IS NOT NULL;
CREATE INDEX notifications_recipient_idx
    ON notify.notifications (tenant_id, recipient_id, created_at DESC);

CREATE TABLE notify.dead_letters (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id     uuid NOT NULL,
    event_type   text NOT NULL,
    error        text NOT NULL,
    payload      jsonb NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now()
);
