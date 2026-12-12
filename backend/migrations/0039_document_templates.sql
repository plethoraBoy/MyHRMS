-- Document templates: reusable {placeholder} letter/document bodies that HR
-- turns into real versioned documents in one step (generate endpoint).
CREATE TABLE IF NOT EXISTS org.document_templates (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    name              text NOT NULL,
    category          text NOT NULL DEFAULT 'letter'
                      CHECK (category IN ('policy','contract','letter','certificate','id_proof','general','other')),
    body_template     text NOT NULL,
    created_by_user_id uuid NOT NULL,
    created_at        timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, name)
);
