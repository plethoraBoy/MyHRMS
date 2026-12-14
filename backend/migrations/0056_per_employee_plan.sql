-- Per-employee billing model: the Starter plan charges ₹25 (2500 paise) per
-- billable active employee per month. Billable = status IN ('active',
-- 'probation'), the same definition as the plan seat cap, so an employee is
-- never double-counted across records (one row per employee per tenant).

ALTER TABLE shared.subscription_plans
    ADD COLUMN IF NOT EXISTS billing_model text NOT NULL DEFAULT 'flat'
        CHECK (billing_model IN ('flat','per_employee'));

INSERT INTO shared.subscription_plans (code, name, description, price_cents, currency, interval, status, billing_model)
VALUES ('starter', 'Starter',
        '₹25 per active employee per month (active + probation), billed monthly',
        2500, 'INR', 'month', 'active', 'per_employee')
ON CONFLICT (code) DO NOTHING;

UPDATE shared.subscription_plans
SET price_cents = 2500, currency = 'INR', interval = 'month', status = 'active', billing_model = 'per_employee'
WHERE code = 'starter';

-- All standard modules in the base plan; only the AI assistant (genuine
-- third-party cost) and the platform console itself are excluded.
INSERT INTO shared.plan_modules (plan, module_code, enabled)
SELECT 'starter', code, true
FROM shared.product_modules
WHERE enabled AND lifecycle IN ('active','published','deployed')
  AND code NOT IN ('ai_assistant','platform')
ON CONFLICT DO NOTHING;
