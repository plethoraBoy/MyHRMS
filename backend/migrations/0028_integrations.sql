-- Developer tools: integration registry and signed webhook delivery log.
CREATE TABLE IF NOT EXISTS shared.integrations (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code        text NOT NULL UNIQUE,
    name        text NOT NULL,
    kind        text NOT NULL DEFAULT 'webhook',
    endpoint    text NOT NULL DEFAULT '',
    config      jsonb NOT NULL DEFAULT '{}',
    secret_ref  text,
    status      text NOT NULL DEFAULT 'active',
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS shared.webhook_deliveries (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    integration_id uuid NOT NULL REFERENCES shared.integrations(id) ON DELETE CASCADE,
    event         text NOT NULL,
    payload       jsonb NOT NULL DEFAULT '{}',
    status_code   integer,
    status        text NOT NULL DEFAULT 'failed',
    error         text,
    duration_ms   integer NOT NULL DEFAULT 0,
    created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS webhook_deliveries_integration_idx
    ON shared.webhook_deliveries (integration_id, created_at DESC);
