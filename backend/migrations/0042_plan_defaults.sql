-- Consistent plan catalogue defaults. Existing tenants keep their explicitly
-- configured subscription (tenant_subscription_plans is untouched); new
-- tenants receive the configured default plan at creation (standard) and
-- module assignments materialise from the plan via the entitlement sync.
INSERT INTO shared.subscription_plans (code, name, description, price_cents, currency, interval, status)
VALUES
  ('professional', 'Professional', 'Core HR plus assets, workforce planning, engagement, travel and forms', 0, 'INR', 'month', 'active'),
  ('trial', 'Trial', 'Core HR modules for evaluation', 0, 'INR', 'month', 'active'),
  ('custom', 'Custom', 'Negotiated entitlement set (modules granted explicitly per tenant)', 0, 'INR', 'month', 'active')
ON CONFLICT (code) DO NOTHING;

-- Professional = standard set + expansion add-ons.
INSERT INTO shared.plan_modules (plan, module_code)
SELECT 'professional', code FROM shared.product_modules
WHERE code IN ('employees','organization','leave','attendance','notifications','access','onboarding','analytics','documents',
               'assets','workforce','engagement','travel','forms')
ON CONFLICT DO NOTHING;

-- Trial = standard set.
INSERT INTO shared.plan_modules (plan, module_code)
SELECT 'trial', code FROM shared.product_modules
WHERE code IN ('employees','organization','leave','attendance','notifications','access','onboarding','analytics','documents')
ON CONFLICT DO NOTHING;

-- Enterprise = every globally available module (idempotent re-assertion for
-- modules registered after 0023/0037).
INSERT INTO shared.plan_modules (plan, module_code)
SELECT 'enterprise', code FROM shared.product_modules
WHERE lifecycle IN ('active','published','deployed')
ON CONFLICT DO NOTHING;
