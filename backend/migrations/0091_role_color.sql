-- Per-role display color (semantic chip color key). Nullable: existing roles fall back to deterministic assignment.
ALTER TABLE auth.roles ADD COLUMN IF NOT EXISTS color text;
