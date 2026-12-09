-- Reusable permission resolution: role defaults UNION per-user extra grants.
-- One definition used by login (JWT claims) and access-management screens.
CREATE OR REPLACE FUNCTION auth.effective_permissions(p_user_id uuid)
RETURNS SETOF text
LANGUAGE sql
STABLE
AS $$
  SELECT DISTINCT permission_code FROM (
    SELECT rp.permission_code
    FROM auth.role_permissions rp
    JOIN auth.user_roles ur ON ur.role_id = rp.role_id
    WHERE ur.user_id = p_user_id
    UNION
    SELECT up.permission_code
    FROM auth.user_permissions up
    WHERE up.user_id = p_user_id
  ) merged
  ORDER BY 1;
$$;
