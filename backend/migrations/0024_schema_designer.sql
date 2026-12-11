-- MyHRMSAdmin Database Schema Designer (control plane metadata only).
-- Generated DDL is applied to platform DB or to a named tenant's dedicated DB.

CREATE TABLE IF NOT EXISTS shared.entity_definitions (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code         text NOT NULL UNIQUE,
    name         text NOT NULL,
    module_code  text REFERENCES shared.product_modules(code) ON DELETE SET NULL,
    owner        text NOT NULL CHECK (owner IN ('platform','tenant')),
    target_schema text NOT NULL DEFAULT 'app',
    description  text NOT NULL DEFAULT '',
    status       text NOT NULL DEFAULT 'draft',
    version      text NOT NULL DEFAULT '1.0.0',
    created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS shared.entity_columns (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_id      uuid NOT NULL REFERENCES shared.entity_definitions(id) ON DELETE CASCADE,
    name           text NOT NULL,
    data_type      text NOT NULL,
    nullable       boolean NOT NULL DEFAULT true,
    primary_key    boolean NOT NULL DEFAULT false,
    is_unique      boolean NOT NULL DEFAULT false,
    indexed        boolean NOT NULL DEFAULT false,
    default_value  text,
    references_table  text,
    references_column text,
    position       integer NOT NULL DEFAULT 0,
    UNIQUE (entity_id, name)
);
CREATE INDEX IF NOT EXISTS entity_columns_entity_idx ON shared.entity_columns (entity_id, position);

CREATE TABLE IF NOT EXISTS shared.generated_migrations (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_id  uuid NOT NULL REFERENCES shared.entity_definitions(id) ON DELETE CASCADE,
    version    text NOT NULL,
    sql        text NOT NULL,
    stage      text NOT NULL DEFAULT 'generated',
    applied_to jsonb NOT NULL DEFAULT '[]',
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS generated_migrations_entity_idx
    ON shared.generated_migrations (entity_id, created_at DESC);
