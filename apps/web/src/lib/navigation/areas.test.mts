import assert from "node:assert/strict";
import { test } from "node:test";

import { isSchoolOnlyAccess } from "./areas.ts";

test("school-only user hides the My Profile area", () => {
  assert.equal(
    isSchoolOnlyAccess(
      ["school.dashboard.view", "school.medicines.view", "school.stock.manage"],
      true,
    ),
    true,
  );
});

test("HRMS-side access keeps both areas", () => {
  assert.equal(isSchoolOnlyAccess(["school.dashboard.view", "employee.view"], true), false);
  assert.equal(isSchoolOnlyAccess(["*"], true), false);
});

test("without school sections nothing is school-only", () => {
  assert.equal(isSchoolOnlyAccess(["school.dashboard.view"], false), false);
  assert.equal(isSchoolOnlyAccess([], false), false);
});

test("no permissions at all is not school-only", () => {
  assert.equal(isSchoolOnlyAccess([], true), false);
});
