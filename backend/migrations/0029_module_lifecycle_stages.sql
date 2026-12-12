-- Expand the module lifecycle to the controlled release sequence:
-- draft -> generated -> validated -> approved -> published -> deployed.
ALTER TABLE shared.product_modules DROP CONSTRAINT IF EXISTS product_modules_lifecycle_check;
ALTER TABLE shared.product_modules ADD CONSTRAINT product_modules_lifecycle_check
    CHECK (lifecycle IN ('draft','development','testing','approved','published','active','deployed','deprecated','archived'));
