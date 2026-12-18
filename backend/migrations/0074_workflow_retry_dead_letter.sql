-- Workflow engine depth: retry policy and dead-letter management on the
-- existing workflow model (no second engine).
--
-- A failed step action increments attempts and keeps the last error. Once
-- attempts reach max_attempts the instance is dead-lettered (dead_lettered_at
-- set) and refuses further advances until it is replayed. A successful
-- advance resets the counters.
--
-- tenant: per-organization workflow state (org.workflow_instances).

ALTER TABLE org.workflow_instances
    ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS max_attempts integer NOT NULL DEFAULT 3,
    ADD COLUMN IF NOT EXISTS dead_lettered_at timestamptz,
    ADD COLUMN IF NOT EXISTS last_error text;

-- Keep the retry policy sane on databases that already carry the columns.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'workflow_instances_retry_policy_check'
    ) THEN
        ALTER TABLE org.workflow_instances
            ADD CONSTRAINT workflow_instances_retry_policy_check
            CHECK (attempts >= 0 AND max_attempts > 0);
    END IF;
END $$;

-- Dead-letter listing is tenant-scoped and only ever reads parked rows.
CREATE INDEX IF NOT EXISTS workflow_instances_dead_letters_idx
    ON org.workflow_instances (tenant_id, dead_lettered_at DESC)
    WHERE dead_lettered_at IS NOT NULL;

-- Step history now also records failed advances and replays. Drop the old
-- inline check first so the guarded re-add installs the widened action set.
ALTER TABLE org.workflow_step_events
    DROP CONSTRAINT IF EXISTS workflow_step_events_action_check;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'workflow_step_events_action_check'
    ) THEN
        ALTER TABLE org.workflow_step_events
            ADD CONSTRAINT workflow_step_events_action_check
            CHECK (action IN ('started','approved','rejected','skipped','completed','failed','replayed'));
    END IF;
END $$;
