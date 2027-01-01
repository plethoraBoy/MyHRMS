
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const BASE = "http://127.0.0.1:3000";
const SHOTS = "qa-shots";
mkdirSync(SHOTS, { recursive: true });

let browser;
try {
  browser = await chromium.launch();
} catch (e) {
  console.log(JSON.stringify({ launchError: String(e && e.message || e), stack: String(e && e.stack || "") }, null, 2));
  process.exit(1);
}

const summary = [];
let fallbackUsed = false;

async function newPage(viewport) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  let consoleErrors = [];
  let failedRequests = [];
  page.on("console", msg => { if (msg.type() === "error") consoleErrors.push(msg.text()); });
  page.on("pageerror", err => consoleErrors.push("pageerror: " + String(err && err.message || err)));
  page.on("response", res => { if (res.status() >= 400) failedRequests.push(res.status() + " " + res.url()); });
  page.on("requestfailed", req => failedRequests.push("FAILED " + req.url() + " " + (req.failure()?.errorText || "")));
  return { context, page, take: () => { const s = { consoleErrors: [...consoleErrors], failedRequests: [...failedRequests] }; consoleErrors = []; failedRequests = []; return s; }, };
}

async function overflow(page) {
  return await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth, overflowX: document.documentElement.scrollWidth > window.innerWidth }));
}

async function setDark(page) {
  // Prefer real toggle button (aria-label Switch to dark theme)
  const btn = page.getByRole("button", { name: /switch to dark theme/i }).first();
  try {
    if (await btn.count() > 0) {
      await btn.click({ timeout: 3000 });
      await page.waitForFunction(() => document.documentElement.classList.contains("dark"), null, { timeout: 3000 });
      await page.waitForTimeout(800);
      return "button";
    }
  } catch (_) {}
  fallbackUsed = true;
  await page.evaluate(() => { localStorage.setItem("myhrms-theme", "dark"); document.documentElement.classList.add("dark"); });
  await page.waitForTimeout(500);
  return "fallback";
}

async function setLight(page) {
  const btn = page.getByRole("button", { name: /switch to light theme/i }).first();
  try {
    if (await btn.count() > 0) {
      await btn.click({ timeout: 3000 });
      await page.waitForFunction(() => !document.documentElement.classList.contains("dark"), null, { timeout: 3000 });
      await page.waitForTimeout(800);
      return "button";
    }
  } catch (_) {}
  fallbackUsed = true;
  await page.evaluate(() => { localStorage.setItem("myhrms-theme", "light"); document.documentElement.classList.remove("dark"); });
  await page.waitForTimeout(500);
  return "fallback";
}

async function capture(label, pagePath, viewportName, viewport, shotLight, shotDark) {
  const { context, page, take } = await newPage(viewport);
  // light: clear storage first via about:blank-ish? goto page then set light explicitly for determinism
  await page.goto(BASE + pagePath, { waitUntil: "networkidle", timeout: 30000 }).catch(async () => { await page.waitForTimeout(2000); });
  await page.waitForTimeout(500);
  await setLight(page).catch(()=>{});
  await page.screenshot({ path: shotLight });
  let ov = await overflow(page);
  let cur = take();
  summary.push({ page: pagePath, theme: "light", viewport: viewportName, finalUrl: page.url(), title: await page.title(), ...cur, ...ov });
  const how = await setDark(page);
  await page.screenshot({ path: shotDark });
  ov = await overflow(page);
  cur = take();
  summary.push({ page: pagePath, theme: "dark", viewport: viewportName, finalUrl: page.url(), title: await page.title(), ...cur, ...ov, toggle: how });
  await context.close();
}

// NOTE: capture() above resets collectors after initial goto+settle, so light segment includes post-settle errors only; dark segment includes toggle-period errors.
await capture("login", "/login", "1440x900", { width: 1440, height: 900 }, SHOTS + "/login-light.png", SHOTS + "/login-dark.png");
await capture("platform-login", "/platform/login", "1440x900", { width: 1440, height: 900 }, SHOTS + "/platform-login-light.png", SHOTS + "/platform-login-dark.png");
await capture("offline", "/offline", "1440x900", { width: 1440, height: 900 }, SHOTS + "/offline-light.png", SHOTS + "/offline-dark.png");

// / unauthenticated
{
  const { context, page, take } = await newPage({ width: 1440, height: 900 });
  await page.goto(BASE + "/", { waitUntil: "networkidle", timeout: 30000 }).catch(async () => { await page.waitForTimeout(2000); });
  await page.waitForTimeout(1000);
  const ov = await overflow(page); const cur = take();
  summary.push({ page: "/", theme: "unauthenticated", viewport: "1440x900", finalUrl: page.url(), title: await page.title(), ...cur, ...ov });
  await context.close();
}

// mobile 390x844 /login
await capture("login-mobile", "/login", "390x844", { width: 390, height: 844 }, SHOTS + "/login-mobile-light.png", SHOTS + "/login-mobile-dark.png");

await browser.close();
console.log(JSON.stringify({ fallbackUsed, summary }, null, 2));
