import assert from "node:assert/strict";
import { test } from "node:test";

import { defaultDeepLinkPolicy, validateDeepLink } from "./deep-links.ts";

test("accepts the custom scheme and folds the host into the path", () => {
  assert.equal(validateDeepLink("myhrms://sso/callback?code=abc"), "/sso/callback?code=abc");
  assert.equal(validateDeepLink("myhrms:///accept-invite?code=xyz"), "/accept-invite?code=xyz");
});

test("rejects other schemes and unknown https hosts", () => {
  assert.equal(validateDeepLink("javascript:alert(1)"), null);
  assert.equal(validateDeepLink("http://myhrms.app/sso/callback"), null);
  assert.equal(validateDeepLink("https://evil.example/sso/callback"), null);
});

test("rejects credentials smuggled in the URL", () => {
  assert.equal(validateDeepLink("myhrms://sso/callback?access_token=secret"), null);
  assert.equal(validateDeepLink("myhrms://sso/callback?refresh_token=secret"), null);
  assert.equal(validateDeepLink("myhrms://user:pass@sso/callback"), null);
});

test("rejects paths outside the allow-list", () => {
  const policy = { ...defaultDeepLinkPolicy, allowedPathPrefixes: ["/sso/callback"] };
  assert.equal(validateDeepLink("myhrms://sso/callback?code=abc", policy), "/sso/callback?code=abc");
  assert.equal(validateDeepLink("myhrms://payroll/run/1", policy), null);
});

test("accepts allow-listed universal link hosts", () => {
  const policy = { ...defaultDeepLinkPolicy, universalHosts: ["app.myhrms.example"] };
  assert.equal(validateDeepLink("https://app.myhrms.example/accept-invite?code=1", policy), "/accept-invite?code=1");
});
