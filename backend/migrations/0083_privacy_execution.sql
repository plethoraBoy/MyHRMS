-- Privacy execution: act on fulfilled data-subject requests and apply the
-- configured retention policies. 0077 created the workflow and the settings;
-- this migration adds the bookkeeping that records what was actually done.
--
-- Operational tooling only, like 0077: an execution record is not a legal
-- compliance determination.

ALTER TABLE shared.privacy_requests
    ADD COLUMN IF NOT EXISTS executed_at timestamptz,
    ADD COLUMN IF NOT EXISTS execution_note text,
    -- What a fulfilled erasure asked to delete/anonymize and what was touched.
    ADD COLUMN IF NOT EXISTS erasure_targets jsonb NOT NULL DEFAULT '[]'::jsonb;

-- One ledger row per (tenant, data class, run day). The unique key is the
-- idempotency guard: a repeated run replays the recorded outcome instead of
-- deleting again, and the row is the durable record of a retention pass even
-- when the audit log itself is what got pruned.
CREATE TABLE IF NOT EXISTS shared.retention_runs (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    data_class    text NOT NULL,
    period_start  date NOT NULL,
    rows_affected bigint NOT NULL DEFAULT 0,
    status        text NOT NULL DEFAULT 'running'
                  CHECK (status IN ('running', 'succeeded', 'failed', 'skipped')),
    error         text,
    created_at    timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, data_class, period_start)
);
CREATE INDEX IF NOT EXISTS retention_runs_tenant_idx
    ON shared.retention_runs (tenant_id, created_at DESC);
