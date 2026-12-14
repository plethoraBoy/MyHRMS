-- MyHRMS Connect: E2EE mail/chat foundation. The server stores only public
-- keys and ciphertext envelopes; private keys never leave the client device
-- (see docs/MYHRMS_CONNECT.md). Tenant-scoped like every other domain.

CREATE SCHEMA IF NOT EXISTS connect;

CREATE TABLE IF NOT EXISTS connect.devices (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    user_id       uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    device_name   text NOT NULL DEFAULT 'Web browser',
    public_key_jwk jsonb NOT NULL,
    fingerprint   text NOT NULL,
    status        text NOT NULL DEFAULT 'active'
                  CHECK (status IN ('active', 'revoked')),
    created_at    timestamptz NOT NULL DEFAULT now(),
    last_seen_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS connect_devices_user_idx
    ON connect.devices (tenant_id, user_id, status);

CREATE TABLE IF NOT EXISTS connect.conversations (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    kind        text NOT NULL DEFAULT 'direct'
                CHECK (kind IN ('direct', 'group')),
    name        text,
    created_by  uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS connect_conversations_tenant_idx
    ON connect.conversations (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS connect.conversation_members (
    tenant_id       uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    conversation_id uuid NOT NULL REFERENCES connect.conversations(id) ON DELETE CASCADE,
    user_id         uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    role            text NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
    joined_at       timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (conversation_id, user_id)
);
CREATE INDEX IF NOT EXISTS connect_members_user_idx
    ON connect.conversation_members (tenant_id, user_id);

CREATE TABLE IF NOT EXISTS connect.messages (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    conversation_id uuid NOT NULL REFERENCES connect.conversations(id) ON DELETE CASCADE,
    sender_user_id  uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    kind            text NOT NULL DEFAULT 'chat' CHECK (kind IN ('chat', 'mail')),
    envelope        jsonb NOT NULL,
    created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS connect_messages_conv_idx
    ON connect.messages (conversation_id, created_at);

CREATE TABLE IF NOT EXISTS connect.attachments (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    conversation_id     uuid NOT NULL REFERENCES connect.conversations(id) ON DELETE CASCADE,
    message_id          uuid REFERENCES connect.messages(id) ON DELETE SET NULL,
    sender_user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    envelope            jsonb NOT NULL,
    size_bytes          bigint NOT NULL CHECK (size_bytes >= 0 AND size_bytes <= 524288),
    created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS connect_attachments_conv_idx
    ON connect.attachments (conversation_id, created_at);

INSERT INTO auth.permissions (code, description) VALUES
    ('connect.use', 'Use MyHRMS Connect encrypted mail and chat')
ON CONFLICT (code) DO NOTHING;

INSERT INTO auth.role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM auth.roles r JOIN auth.permissions p
  ON p.code = 'connect.use'
WHERE r.tenant_id IS NULL
  AND r.name IN ('super_admin', 'tenant_admin', 'hr_manager', 'hr_executive', 'manager', 'employee')
ON CONFLICT DO NOTHING;

INSERT INTO shared.product_modules
    (code, name, description, version, enabled, category, module_type,
     frontend_route, backend_service, api_namespace, db_ownership,
     dependencies, permissions, lifecycle)
VALUES
    ('connect', 'MyHRMS Connect', 'End-to-end encrypted mail and chat (server stores ciphertext only)',
     '1.0.0', true, 'Communication', 'domain',
     '/connect', 'connect', '/api/v1/connect', 'tenant',
     '[]'::jsonb, '["connect.use"]'::jsonb, 'active')
ON CONFLICT (code) DO NOTHING;

INSERT INTO shared.tenant_module_assignments (tenant_id, module_code, enabled)
SELECT t.id, 'connect', true FROM org.tenants t
ON CONFLICT DO NOTHING;
