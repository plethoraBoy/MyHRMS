-- API Studio generation: record the artifacts produced for a definition and
-- when they were generated. A definition stays 'draft' until generation has
-- produced compilable code and a recorded test call succeeds.
ALTER TABLE shared.api_definitions
    ADD COLUMN IF NOT EXISTS artifacts jsonb NOT NULL DEFAULT '[]',
    ADD COLUMN IF NOT EXISTS generated_at timestamptz;
