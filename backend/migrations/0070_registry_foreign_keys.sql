-- Registry foreign keys and redundant-index cleanup
-- (docs/audit/DATABASE_REVIEW.md sections 5-6).

-- API definitions referenced four permission codes that were never added to the
-- catalogue. Register them so the FK below can hold for existing rows too.
INSERT INTO auth.permissions (code, description)
VALUES
    ('auth.login', 'Sign in'),
    ('auth.mfa.manage', 'Manage multi-factor authentication'),
    ('organization.view', 'View organization masters'),
    ('platform.manage', 'Manage the platform control plane')
ON CONFLICT (code) DO NOTHING;

-- NOT VALID keeps any pre-existing orphan rows while enforcing the reference
-- for every new row: a typo can no longer create an un-entitled plan or an
-- unknown permission silently.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'plan_modules_plan_fkey') THEN
        ALTER TABLE shared.plan_modules
            ADD CONSTRAINT plan_modules_plan_fkey
            FOREIGN KEY (plan) REFERENCES shared.subscription_plans (code)
            ON DELETE CASCADE NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tenant_subscription_plans_plan_fkey') THEN
        ALTER TABLE shared.tenant_subscription_plans
            ADD CONSTRAINT tenant_subscription_plans_plan_fkey
            FOREIGN KEY (plan) REFERENCES shared.subscription_plans (code)
            NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscription_invoices_plan_fkey') THEN
        ALTER TABLE shared.subscription_invoices
            ADD CONSTRAINT subscription_invoices_plan_fkey
            FOREIGN KEY (plan) REFERENCES shared.subscription_plans (code)
            NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'module_requests_module_code_fkey') THEN
        ALTER TABLE shared.module_requests
            ADD CONSTRAINT module_requests_module_code_fkey
            FOREIGN KEY (module_code) REFERENCES shared.product_modules (code)
            NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'api_definitions_permission_fkey') THEN
        ALTER TABLE shared.api_definitions
            ADD CONSTRAINT api_definitions_permission_fkey
            FOREIGN KEY (permission) REFERENCES auth.permissions (code)
            NOT VALID;
    END IF;
END $$;

-- Exact duplicates of the UNIQUE indexes already on these tables.
DROP INDEX IF EXISTS leave.holidays_tenant_date_idx;
DROP INDEX IF EXISTS org.designations_tenant_idx;
