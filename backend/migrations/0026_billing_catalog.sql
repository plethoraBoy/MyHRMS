-- Subscription plan catalogue and entitlement source tracking.
CREATE TABLE IF NOT EXISTS shared.subscription_plans (
    code        text PRIMARY KEY,
    name        text NOT NULL,
    description text NOT NULL DEFAULT '',
    price_cents integer NOT NULL DEFAULT 0,
    currency    text NOT NULL DEFAULT 'INR',
    interval    text NOT NULL DEFAULT 'month',
    status      text NOT NULL DEFAULT 'active',
    created_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE shared.tenant_module_assignments
    ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'explicit';

INSERT INTO shared.subscription_plans (code, name, description, price_cents)
VALUES ('standard', 'Standard', 'Core HR modules for one organisation', 0),
       ('enterprise', 'Enterprise', 'All modules and features', 0)
ON CONFLICT (code) DO NOTHING;
