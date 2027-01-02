import { defineConfig, devices } from "@playwright/test";

/**
 * Runs against the live local stack (web on :3000, API on :8080).
 * Prerequisites: docker compose postgres/redis, backend services, web dev server,
 * and a bootstrapped administrator (see README).
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  // One retry in CI only: the full-stack flow drives real animations and
  // popovers and has historically been flaky. Deterministic bugs are fixed,
  // not hidden: a consistently broken flow still fails both attempts.
  retries: process.env.CI ? 1 : 0,
  // CI runs against a rate-limited gateway (120 req/min/IP). A single worker
  // keeps the visual-qa sweep and workflow test from compounding into 429s.
  workers: process.env.CI ? 1 : undefined,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    actionTimeout: 10_000,
    navigationTimeout: 30_000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
