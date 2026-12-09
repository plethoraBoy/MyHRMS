-- Reusable database functions for tenant-safe operations.
-- These centralise repeated SQL patterns; services can call them instead of duplicating checks.
-- Existing inline queries remain valid (backward compatible).

CREATE OR REPLACE FUNCTION shared.touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- Returns true when the user belongs to the given tenant and is active.
CREATE OR REPLACE FUNCTION shared.user_in_tenant(p_tenant_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM auth.users u
    WHERE u.id = p_user_id AND u.tenant_id = p_tenant_id AND u.status = 'active'
  );
$$;

-- Central audit writer so services share one insert shape.
CREATE OR REPLACE FUNCTION shared.write_audit(
  p_tenant_id uuid,
  p_actor_id uuid,
  p_action text,
  p_entity_type text,
  p_entity_id uuid,
  p_metadata jsonb DEFAULT '{}'::jsonb
) RETURNS void
LANGUAGE sql
AS $$
  INSERT INTO shared.audit_logs (tenant_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (p_tenant_id, p_actor_id, p_action, p_entity_type, p_entity_id, COALESCE(p_metadata, '{}'::jsonb));
$$;
