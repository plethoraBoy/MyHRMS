#!/usr/bin/env node
/**
 * Builds the static bundle consumed by the Tauri shell (apps/native).
 *
 * The web app keeps its path-param routes ([id]) for the Node deployment,
 * but a static export cannot prerender arbitrary identifiers and must not
 * fabricate them. For the native build only:
 *   1. path-param route folders are moved aside (they are unreachable in the
 *      shell: native navigation uses the /view?id= equivalents),
 *   2. Next.js runs with output: export,
 *   3. the folders are restored (also on failure) and the bundle is copied
 *      to apps/native/dist.
 *
 * Usage: node scripts/build-native.mjs
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WEB = path.join(ROOT, "apps", "web");
const APP_DIR = path.join(WEB, "src", "app", "(app)");
const STASH = path.join(WEB, ".native-stash");
const OUT = path.join(WEB, "out");
const NATIVE_DIST = path.join(ROOT, "apps", "native", "dist");

const DYNAMIC_ROUTES = [
  "platform/organizations/[organizationId]",
  "platform/support/tickets/[ticketId]",
  "platform/billing/invoices/[invoiceId]",
  "my-work/students/[studentId]",
];

// A native bundle without an API endpoint starts into a fatal error page:
// the device's localhost is not the backend. Refuse to build one.
if (!process.env.NEXT_PUBLIC_API_BASE_URL) {
  console.error(
    "NEXT_PUBLIC_API_BASE_URL is required for a native build (e.g. https://api.myhrms.example or http://localhost:8080 for local testing with adb reverse).",
  );
  process.exit(1);
}

async function stash() {
  await rm(STASH, { recursive: true, force: true });
  for (const route of DYNAMIC_ROUTES) {
    const source = path.join(APP_DIR, route);
    if (!existsSync(source)) continue;
    const target = path.join(STASH, route);
    await mkdir(path.dirname(target), { recursive: true });
    await rename(source, target);
  }
}

async function restore() {
  for (const route of DYNAMIC_ROUTES) {
    const stashed = path.join(STASH, route);
    const target = path.join(APP_DIR, route);
    if (!existsSync(stashed)) continue;
    await mkdir(path.dirname(target), { recursive: true });
    await rename(stashed, target);
  }
  await rm(STASH, { recursive: true, force: true });
}

let exitCode = 1;
try {
  await stash();
  const yarn = process.platform === "win32" ? "yarn.cmd" : "yarn";
  const result = spawnSync(yarn, ["workspace", "web", "build"], {
    cwd: ROOT,
    stdio: "inherit",
    shell: process.platform === "win32",
    env: { ...process.env, NEXT_BUILD_TARGET: "native", NEXT_PUBLIC_APP_TARGET: "native" },
  });
  if (result.status !== 0) {
    throw new Error(`next build failed with exit code ${result.status}`);
  }
  if (!existsSync(OUT)) throw new Error("next build did not produce apps/web/out");
  await rm(NATIVE_DIST, { recursive: true, force: true });
  await cp(OUT, NATIVE_DIST, { recursive: true });
  console.log(`native bundle copied to ${NATIVE_DIST}`);
  exitCode = 0;
} catch (error) {
  console.error(`native build failed: ${error instanceof Error ? error.message : error}`);
} finally {
  await restore();
}
process.exit(exitCode);
