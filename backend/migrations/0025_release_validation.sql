-- Release validation evidence for generated module scaffolding.
ALTER TABLE shared.module_releases
    ADD COLUMN IF NOT EXISTS validation_log text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS artifacts jsonb NOT NULL DEFAULT '[]';

CREATE TABLE IF NOT EXISTS shared.platform_release_checks (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    release_id  uuid NOT NULL REFERENCES shared.module_releases(id) ON DELETE CASCADE,
    check_type  text NOT NULL CHECK (check_type IN ('format','compile','test')),
    status      text NOT NULL CHECK (status IN ('passed','failed')),
    output      text NOT NULL DEFAULT '',
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_release_checks_release_idx
    ON shared.platform_release_checks (release_id, created_at);
