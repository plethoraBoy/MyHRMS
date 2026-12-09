-- Platform support tickets and notices (control plane only).
CREATE TABLE IF NOT EXISTS shared.support_tickets (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid REFERENCES org.tenants(id) ON DELETE CASCADE,
    title       text NOT NULL,
    category    text NOT NULL DEFAULT 'general',
    priority    text NOT NULL DEFAULT 'normal'
                CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
    status      text NOT NULL DEFAULT 'open'
                CHECK (status IN ('open', 'in_progress', 'waiting', 'resolved', 'closed')),
    assignee    text,
    sla_due_at  timestamptz,
    description text NOT NULL DEFAULT '',
    created_by  uuid,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS support_tickets_tenant_idx
    ON shared.support_tickets (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS shared.support_ticket_comments (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id   uuid NOT NULL REFERENCES shared.support_tickets(id) ON DELETE CASCADE,
    author      text NOT NULL,
    body        text NOT NULL,
    internal    boolean NOT NULL DEFAULT false,
    attachment_url text,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS support_ticket_comments_ticket_idx
    ON shared.support_ticket_comments (ticket_id, created_at);

CREATE TABLE IF NOT EXISTS shared.platform_announcements (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    kind        text NOT NULL DEFAULT 'announcement'
                CHECK (kind IN ('announcement', 'maintenance')),
    title       text NOT NULL,
    body        text NOT NULL DEFAULT '',
    starts_at   timestamptz,
    ends_at     timestamptz,
    created_by  uuid,
    created_at  timestamptz NOT NULL DEFAULT now()
);
