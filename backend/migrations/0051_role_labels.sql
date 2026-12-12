-- 0051: optional display label for roles. (0050 was taken by session-idle
-- expiry before this file was applied anywhere.)
--
-- Role `name` values (employee, hr_manager, super_admin, ...) are codes the
-- server checks during sign-in, so they must never be renamed in place. A
-- workspace that shows its own wording sets `label` on its tenant-scoped
-- copy of a built-in role (see auth update_role): the UI displays the label,
-- every permission/role check keeps using the unchanged code.
ALTER TABLE auth.roles ADD COLUMN IF NOT EXISTS label text;
