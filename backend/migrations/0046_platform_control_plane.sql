-- Platform control-plane completion: permission catalogue, tenant lifecycle
-- columns, subscription periods, payments ledger, incidents, audit indexes.

-- Platform permission catalogue (enforced alongside the platform-tenant +
-- super_admin gate; "platform.*" codes never grant tenant HR permissions).
INSERT INTO auth.permissions (code, description) VALUES
    ('platform.dashboard.view', 'View platform dashboard'),
    ('platform.tenants.view', 'View tenants'),
    ('platform.tenants.create', 'Create tenants'),
    ('platform.tenants.manage', 'Manage tenant lifecycle'),
    ('platform.tenants.suspend', 'Suspend and reactivate tenants'),
    ('platform.infrastructure.view', 'View infrastructure'),
    ('platform.infrastructure.manage', 'Manage infrastructure and backups'),
    ('platform.billing.view', 'View billing'),
    ('platform.billing.manage', 'Manage plans, subscriptions and invoices'),
    ('platform.modules.view', 'View product modules'),
    ('platform.modules.manage', 'Manage modules, studio and releases'),
    ('platform.security.view', 'View security and audit'),
    ('platform.security.manage', 'Manage security configuration'),
    ('platform.audit.view', 'View platform audit history'),
    ('platform.support.manage', 'Manage support tickets and access grants'),
    ('platform.settings.manage', 'Manage platform settings'),
    ('platform.admins.manage', 'Manage platform administrators')
ON CONFLICT (code) DO NOTHING;

-- Tenant lifecycle (org.tenants.status stays active/suspended for login
-- gating; lifecycle_state tracks the full SaaS state machine).
ALTER TABLE org.tenants ADD COLUMN IF NOT EXISTS lifecycle_state text NOT NULL DEFAULT 'active'
    CHECK (lifecycle_state IN ('registered', 'provisioning', 'provisioned', 'onboarding', 'active', 'suspended', 'decommissioned'));
ALTER TABLE org.tenants ADD COLUMN IF NOT EXISTS registered_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE org.tenants ADD COLUMN IF NOT EXISTS provisioned_at timestamptz;
ALTER TABLE org.tenants ADD COLUMN IF NOT EXISTS billing_contact_email text;
ALTER TABLE org.tenants ADD COLUMN IF NOT EXISTS owner_user_id uuid;
UPDATE org.tenants SET lifecycle_state = CASE WHEN status = 'suspended' THEN 'suspended' ELSE 'active' END
    WHERE lifecycle_state = 'active' AND status = 'suspended';

-- Subscription periods: trials, renewals and grace are no longer prose-only.
ALTER TABLE shared.tenant_subscription_plans ADD COLUMN IF NOT EXISTS trial_ends_at timestamptz;
ALTER TABLE shared.tenant_subscription_plans ADD COLUMN IF NOT EXISTS period_ends_at timestamptz;
ALTER TABLE shared.tenant_subscription_plans ADD COLUMN IF NOT EXISTS cancel_at_period_end boolean NOT NULL DEFAULT false;

-- Payments ledger: an invoice is not paid until a payment row says so.
CREATE TABLE IF NOT EXISTS shared.subscription_payments (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    invoice_id     uuid NOT NULL REFERENCES shared.subscription_invoices(id) ON DELETE CASCADE,
    provider       text NOT NULL DEFAULT 'manual',
    provider_txn   text,
    amount         numeric(12,2) NOT NULL CHECK (amount > 0),
    currency       text NOT NULL,
    status         text NOT NULL DEFAULT 'recorded'
                   CHECK (status IN ('recorded', 'refunded', 'failed', 'void')),
    reference      text,
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS subscription_payments_provider_txn_idx
    ON shared.subscription_payments (provider, provider_txn)
    WHERE provider_txn IS NOT NULL;
CREATE INDEX IF NOT EXISTS subscription_payments_invoice_idx
    ON shared.subscription_payments (invoice_id, created_at DESC);

-- Invoices gain a number, due date and totals the stats endpoint can use.
ALTER TABLE shared.subscription_invoices ADD COLUMN IF NOT EXISTS number bigint GENERATED ALWAYS AS IDENTITY;
ALTER TABLE shared.subscription_invoices ADD COLUMN IF NOT EXISTS due_date date;
ALTER TABLE shared.subscription_invoices ADD COLUMN IF NOT EXISTS paid_at timestamptz;

-- Incidents and alerts (monitoring has a real record now, not prose).
CREATE TABLE IF NOT EXISTS shared.platform_incidents (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title        text NOT NULL,
    severity     text NOT NULL DEFAULT 'minor'
                 CHECK (severity IN ('minor', 'major', 'critical')),
    status       text NOT NULL DEFAULT 'open'
                 CHECK (status IN ('open', 'acknowledged', 'resolved')),
    service      text,
    detail       text,
    created_by   uuid,
    acknowledged_by uuid,
    resolved_at  timestamptz,
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_incidents_status_idx
    ON shared.platform_incidents (status, created_at DESC);

-- Audit explorer: tenant, action and date filters need these.
CREATE INDEX IF NOT EXISTS platform_audit_logs_created_idx
    ON shared.platform_audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS platform_audit_logs_actor_idx
    ON shared.platform_audit_logs (actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_tenant_action_idx
    ON shared.audit_logs (tenant_id, action, created_at DESC);
