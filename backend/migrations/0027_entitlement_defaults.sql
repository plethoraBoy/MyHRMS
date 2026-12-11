-- Existing tenants keep full access; new tenants get the standard plan.
INSERT INTO shared.tenant_subscription_plans (tenant_id, plan, status, limits)
SELECT t.id, 'enterprise', 'active', '{}'
FROM org.tenants t
WHERE t.slug <> 'platform'
ON CONFLICT (tenant_id) DO NOTHING;
