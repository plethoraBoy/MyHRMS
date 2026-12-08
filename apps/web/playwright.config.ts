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
  retries: 0,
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
