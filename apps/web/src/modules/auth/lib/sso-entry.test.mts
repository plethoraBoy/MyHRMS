import assert from "node:assert/strict";
import { test } from "node:test";

import { ssoEntryState } from "./sso-entry.ts";

test("SSO entry is hidden when the deployment has no identity provider", () => {
  assert.deepEqual(ssoEntryState(false, "tenant", "acme"), {
    visible: false,
    disabled: true,
    hint: null,
  });
  assert.deepEqual(ssoEntryState(false, "platform", "platform"), {
    visible: false,
    disabled: true,
    hint: null,
  });
});

test("tenant login shows SSO but blocks it until a workspace is entered", () => {
  const empty = ssoEntryState(true, "tenant", "   ");
  assert.equal(empty.visible, true);
  assert.equal(empty.disabled, true);
  assert.match(empty.hint ?? "", /workspace/i);

  const ready = ssoEntryState(true, "tenant", "acme");
  assert.deepEqual(ready, { visible: true, disabled: false, hint: null });
});

test("platform login shows SSO with the reserved platform workspace", () => {
  const platform = ssoEntryState(true, "platform", "platform");
  assert.deepEqual(platform, { visible: true, disabled: false, hint: null });
});

test("platform SSO stays disabled if its workspace is somehow empty", () => {
  const platform = ssoEntryState(true, "platform", "");
  assert.equal(platform.visible, true);
  assert.equal(platform.disabled, true);
  assert.match(platform.hint ?? "", /workspace/i);
});
