import { expect, test, type Page } from "@playwright/test";

/**
 * Visual QA sweep over every tenant route (see ROUTES below), run against a
 * real seeded tenant session rather than fixtures: login -> visit each route
 * light/dark on desktop/mobile -> assert no console/network errors, no
 * horizontal overflow, and capture screenshots for eyeballing regressions.
 *
 * Requires the live local stack (web :3000, API :8080) and credentials passed
 * through E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD / E2E_TENANT_SLUG, exactly as
 * in workflow.spec.ts. Without E2E_ADMIN_PASSWORD every authenticated test
 * skips itself instead of failing, so this file is safe to leave in the
 * default suite. The unauthorized test needs no credentials and always runs.
 *
 * Why screenshots are a representative subset, not every route x4 viewports:
 * the route tests below already visit all routes for error/overflow checks;
 * multiplying that by desktop/mobile x light/dark (60 routes x4) would blow
 * the 120s config timeout and bury real failures in noise. The screenshot
 * matrix covers one route per area and can be widened route-by-route.
 */
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "admin@abc.local";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "";
// workflow.spec.ts defaults to the "default" tenant; pass E2E_TENANT_SLUG
// (e.g. "e2elocal" for the seeded local tenant) to target a specific one.
const TENANT = process.env.E2E_TENANT_SLUG ?? "default";
// Platform control plane account (MyHRMSAdmin is a separate tenant/surface).
// Optional: without these the platform sweep below skips itself cleanly.
const PLATFORM_EMAIL = process.env.E2E_PLATFORM_EMAIL ?? "";
const PLATFORM_PASSWORD = process.env.E2E_PLATFORM_PASSWORD ?? "";
const PLATFORM_TENANT = process.env.E2E_PLATFORM_TENANT_SLUG ?? "platform";

/** Theme persistence used by src/components/theme-toggle.tsx. */
const THEME_KEY = "myhrms-theme";

interface RouteDef {
  /** App Router path; dynamic segments keep their [param] placeholder. */
  path: string;
  /** Parent list page used to discover a real id/link for dynamic routes. */
  dynamicParent?: string;
  /** First link on dynamicParent matching this pattern resolves the route. */
  dynamicLink?: RegExp;
}

/**
 * Every non-platform page under src/app/(app). Enumerated from page.tsx files
 * (60 routes at time of writing); platform/* lives under a separate control
 * plane and is probed separately in "platform routes deny tenant sessions".
 * Add new (app) pages here when they ship — the check-links CI job guards
 * that the paths exist, this table guards that they render cleanly.
 */
const ROUTES: Record<string, RouteDef[]> = {
  dashboard: [
    { path: "/" },
    { path: "/my-work/dashboard" },
    { path: "/calendar" },
    { path: "/notifications" },
    { path: "/approvals" },
  ],
  people: [
    { path: "/employees" },
    { path: "/users" },
    { path: "/my-work/users" },
    { path: "/my-work/roles" },
    { path: "/my-work/permissions" },
    { path: "/access" },
    { path: "/attendance" },
    { path: "/leave" },
    { path: "/onboarding" },
    { path: "/workforce" },
    { path: "/performance" },
    { path: "/engagement" },
    { path: "/learning" },
    { path: "/recruitment" },
  ],
  finance: [
    { path: "/payroll" },
    { path: "/expenses" },
    { path: "/benefits" },
    { path: "/assets" },
    { path: "/warehouse" },
    { path: "/travel" },
    { path: "/crm" },
    { path: "/projects" },
    { path: "/connect" },
    { path: "/servicedesk" },
  ],
  school: [
    { path: "/my-work/academic-years" },
    { path: "/my-work/classes-sections" },
    { path: "/my-work/complaints" },
    { path: "/my-work/institutions" },
    { path: "/my-work/students" },
    {
      path: "/my-work/students/[studentId]",
      dynamicParent: "/my-work/students",
      dynamicLink: /^\/my-work\/students\/(?!import$|view$)[^/?#]+$/,
    },
    {
      path: "/my-work/students/view",
      dynamicParent: "/my-work/students",
      dynamicLink: /^\/my-work\/students\/view(?:\?[^#]*)?$/,
    },
    { path: "/my-work/students/import" },
    { path: "/my-work/health-assessments" },
    { path: "/my-work/health-camps" },
    { path: "/my-work/medicines" },
    { path: "/my-work/op-cases" },
    { path: "/my-work/stock" },
    { path: "/my-work/stock/expiry" },
    { path: "/my-work/stock/low-stock" },
    { path: "/my-work/reports/health-camps" },
    { path: "/my-work/reports/health-room" },
    { path: "/my-work/reports/institution-types" },
    { path: "/my-work/reports/medicines" },
    { path: "/my-work/settings/organization" },
    { path: "/my-work/audit-logs" },
  ],
  settings: [
    { path: "/documents" },
    { path: "/forms" },
    { path: "/health-samples" },
    { path: "/posh" },
    { path: "/reports" },
    { path: "/settings" },
    { path: "/settings/modules" },
    { path: "/setup" },
    { path: "/theme" },
    { path: "/workflows" },
  ],
};

/** One representative route per area for the 4-way screenshot matrix. */
const SCREENSHOT_ROUTES: string[] = [
  "/",
  "/employees",
  "/leave",
  "/payroll",
  "/my-work/students",
  "/settings",
];

const DESKTOP = { width: 1440, height: 900 } as const;
const MOBILE = { width: 390, height: 844 } as const;

/** Same /login form flow as workflow.spec.ts login(). */
async function login(
  page: Page,
  email: string,
  password: string,
  tenant = TENANT,
): Promise<void> {
  await page.goto("/login");
  await page.getByRole("textbox", { name: "Workspace" }).fill(tenant);
  await page.getByRole("textbox", { name: "Work email" }).fill(email);
  await page.getByRole("textbox", { name: "Password" }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { name: /Welcome back/ })).toBeVisible();
}

/**
 * Success toasts float over the top-right header actions and intercept
 * clicks for their 5s lifetime (copied from workflow.spec.ts). Dismiss them
 * before interacting with the theme toggle or navigation.
 */
async function dismissToasts(page: Page): Promise<void> {
  const dismiss = page.getByRole("button", { name: "Dismiss notification" });
  for (let attempt = 0; attempt < 5; attempt++) {
    if ((await dismiss.count()) === 0) return;
    await dismiss.first().click({ force: true }).catch(() => undefined);
    await page.waitForTimeout(150);
  }
}

/**
 * Preset the stored theme before any page script runs. theme-toggle.tsx
 * reads `myhrms-theme` from localStorage (and the root layout applies the
 * .dark class pre-paint from it), so an init script is the reliable way to
 * force dark mode on a fresh navigation — media-query emulation alone loses
 * to a previously stored light preference. Guarded: localStorage can throw
 * on non-origin documents (about:blank) during setup.
 */
async function presetTheme(page: Page, theme: "light" | "dark"): Promise<void> {
  await page.addInitScript(
    ([key, value]: [string, string]) => {
      try {
        window.localStorage.setItem(key, value);
      } catch {
        // No storage on this document yet; the post-navigation set in
        // applyTheme() below still lands before the screenshot.
      }
    },
    [THEME_KEY, theme] as [string, string],
  );
}

/** Apply a theme on the current origin, then reload so the pre-paint class lands. */
async function applyTheme(page: Page, theme: "light" | "dark"): Promise<void> {
  await page.evaluate(
    ([key, value]: [string, string]) => {
      window.localStorage.setItem(key, value);
      document.documentElement.classList.toggle("dark", value === "dark");
    },
    [THEME_KEY, theme] as [string, string],
  );
}

/**
 * Resolve a dynamic route to a concrete URL. Seeded ids are not knowable at
 * authoring time, so follow the first matching link on the parent list page
 * (e.g. a student's row link). Returns null when the parent renders no such
 * link (empty tenant) — the caller annotates and skips that one route rather
 * than visiting /my-work/students/%5BstudentId%5D and failing on the stub.
 */
async function resolveRoute(page: Page, route: RouteDef): Promise<string | null> {
  if (!route.dynamicParent || !route.dynamicLink) return route.path;
  await page.goto(route.dynamicParent);
  await page.waitForLoadState("networkidle").catch(() => undefined);
  const links = page.locator("a[href]");
  const count = await links.count();
  for (let i = 0; i < count; i++) {
    const href = await links.nth(i).getAttribute("href");
    if (href && route.dynamicLink.test(href)) return href;
  }
  return null;
}

interface PageProblems {
  consoleErrors: string[];
  failedResponses: string[];
}

/**
 * Capture console errors, uncaught page errors and >=400 responses. Attached
 * before login so early failures are not missed; callers snapshot lengths
 * after login so a clean page is measured from that point. Favicon 404s are
 * ignored — browsers request /favicon.ico independently of the page.
 */
function watchPage(page: Page, sink: PageProblems): void {
  // Two endpoints answer 422 when the signed-in account has no linked
  // employee record (pure admins): /attendance/today (the view renders
  // the friendly not-checked-in state) and /performance/me (the value
  // is simply undefined). The browser's "Failed to load resource" log
  // for those is expected noise, not a defect.
  const isExpected422 = (url: string) =>
    url.includes("/attendance/today") || url.includes("/performance/me");
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    const loc = msg.location();
    const url = loc?.url ?? "";
    if (text.includes("422") && isExpected422(url)) return;
    sink.consoleErrors.push(text);
  });
  page.on("pageerror", (err) => {
    sink.consoleErrors.push(err.message);
  });
  page.on("response", (res) => {
    if (res.status() === 422 && isExpected422(res.url())) return;
    if (res.status() >= 400 && !res.url().endsWith("/favicon.ico")) {
      sink.failedResponses.push(`${res.status()} ${res.url()}`);
    }
  });
}

/**
 * Visit one route and assert the visual-QA invariants: still authenticated
 * (no bounce to /login), no horizontal overflow at the current viewport, and
 * nothing new in the error buckets since the snapshot lengths were taken.
 */
async function visitAndCheck(
  page: Page,
  route: RouteDef,
  problems: PageProblems,
  snapshot: { consoleLen: number; responseLen: number },
): Promise<void> {
  const url = await resolveRoute(page, route);
  if (url === null) {
    test.info().annotations.push({
      type: "visual-qa-skipped",
      description: `dynamic ${route.path}: no matching link on ${route.dynamicParent} (empty tenant?)`,
    });
    return;
  }
  await page.goto(url);
  // networkidle can hang on long-polling/streaming pages; the catch keeps
  // the sweep moving and the explicit expects below do the real asserting.
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await dismissToasts(page);

  expect(page.url(), `${route.path} bounced to login`).not.toContain("/login");

  // Page-level overflow only: scrollWidth on <html> also counts content
  // inside overflow-x-auto containers (e.g. the permissions matrix table,
  // which scrolls within its card by design and never moves the page).
  // Walk the DOM instead and flag only elements that run past the right
  // edge while NOT sitting inside a scroll-clipped ancestor — those are
  // the ones that actually break the layout (contained tables and rails
  // with overflow-x-auto/overflow-hidden parents are excluded).
  const overflow = await page.evaluate(() => {
    let worst = 0;
    const clipped = (el: Element) => {
      let node: Element | null = el;
      while (node && node !== document.body) {
        const s = getComputedStyle(node);
        if (s.overflowX === 'auto' || s.overflowX === 'scroll' || s.overflowX === 'hidden' || s.overflowX === 'clip') return true;
        node = node.parentElement;
      }
      return false;
    };
    for (const el of Array.from(document.querySelectorAll('body *'))) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.right <= window.innerWidth + 1) continue;
      if (!clipped(el)) worst = Math.max(worst, r.right - window.innerWidth);
    }
    return worst;
  });
  expect(overflow, `${route.path} has horizontal overflow`).toBeLessThanOrEqual(1);

  expect(
    problems.consoleErrors.slice(snapshot.consoleLen),
    `${route.path} console/page errors`,
  ).toEqual([]);
  expect(
    problems.failedResponses.slice(snapshot.responseLen),
    `${route.path} responses >= 400`,
  ).toEqual([]);
}

/** Platform control-plane routes (MyHRMSAdmin), visited with a platform
 *  admin session. Dynamic ids are resolved from their parent list pages
 *  exactly like the tenant sweep; unresolved ones annotate-and-skip. */
const PLATFORM_ROUTES: RouteDef[] = [
  { path: "/platform" },
  { path: "/platform/dashboard" },
  { path: "/platform/admin" },
  { path: "/platform/admin/sessions" },
  { path: "/platform/billing" },
  { path: "/platform/billing/plans" },
  { path: "/platform/billing/usage" },
  { path: "/platform/billing/invoices" },
  {
    path: "/platform/billing/invoices/[invoiceId]",
    dynamicParent: "/platform/billing/invoices",
    dynamicLink: /^\/platform\/billing\/invoices\/(?!view$)[^/?#]+$/,
  },
  { path: "/platform/billing/invoices/view" },
  { path: "/platform/infrastructure" },
  { path: "/platform/infrastructure/jobs" },
  { path: "/platform/infrastructure/migrations" },
  { path: "/platform/modules" },
  { path: "/platform/monitoring" },
  { path: "/platform/organizations" },
  { path: "/platform/organizations/new" },
  {
    path: "/platform/organizations/[organizationId]",
    dynamicParent: "/platform/organizations",
    dynamicLink: /^\/platform\/organizations\/(?!new$|view$)[^/?#]+$/,
  },
  { path: "/platform/organizations/view" },
  { path: "/platform/security" },
  { path: "/platform/settings" },
  { path: "/platform/support" },
  { path: "/platform/support/access-grants" },
  { path: "/platform/support/activity" },
  {
    path: "/platform/support/tickets/[ticketId]",
    dynamicParent: "/platform/support/tickets/view",
    dynamicLink: /^\/platform\/support\/tickets\/(?!view$)[^/?#]+$/,
  },
  { path: "/platform/support/tickets/view" },
];

test("visual QA routes: platform", async ({ page }) => {
  test.setTimeout(600000);
  test.skip(!PLATFORM_PASSWORD, "E2E_PLATFORM_PASSWORD is required");
  const problems: PageProblems = { consoleErrors: [], failedResponses: [] };
  watchPage(page, problems);

  await page.setViewportSize(DESKTOP);
  await presetTheme(page, "light");
  await login(page, PLATFORM_EMAIL, PLATFORM_PASSWORD, PLATFORM_TENANT);
  await dismissToasts(page);
  const snapshot = {
    consoleLen: problems.consoleErrors.length,
    responseLen: problems.failedResponses.length,
  };

  for (const route of PLATFORM_ROUTES) {
    await page.waitForTimeout(6000);
    await visitAndCheck(page, route, problems, snapshot);
    snapshot.consoleLen = problems.consoleErrors.length,
    snapshot.responseLen = problems.failedResponses.length;
  }
});

/** One test per area so a broken section fails alone and localizes fast. */
for (const [area, routes] of Object.entries(ROUTES)) {
  test(`visual QA routes: ${area}`, async ({ page }) => {
    // Paced sweeps run several minutes; the default 120s test timeout
    // is too short for the largest areas.
    test.setTimeout(600000);
    test.skip(!ADMIN_PASSWORD, "E2E_ADMIN_PASSWORD is required");
    const problems: PageProblems = { consoleErrors: [], failedResponses: [] };
    watchPage(page, problems);

    await page.setViewportSize(DESKTOP);
    await presetTheme(page, "light");
    await login(page, ADMIN_EMAIL, ADMIN_PASSWORD);
    await dismissToasts(page);
    // Measure each route from here; login-time noise should not fail a page.
    const snapshot = {
      consoleLen: problems.consoleErrors.length,
      responseLen: problems.failedResponses.length,
    };

    for (const route of routes) {
      // Pace visits: the gateway enforces 120 req/min/IP (hardcoded
      // RATE_LIMIT_PER_MINUTE), and a rapid sweep burns that budget and
      // turns later pages into 429s. 6s between pages keeps a full area
      // sweep inside the per-minute window.
      await page.waitForTimeout(6000);
      await visitAndCheck(page, route, problems, snapshot);
      snapshot.consoleLen = problems.consoleErrors.length;
      snapshot.responseLen = problems.failedResponses.length;
    }
  });
}

/**
 * Screenshot matrix: desktop 1440x900 and mobile 390x844, light and dark, for
 * one representative route per area. Dark is forced through the real storage
 * key theme-toggle.tsx uses, so the captures match what users see.
 */
test("visual QA screenshots (desktop/mobile x light/dark)", async ({ page }) => {
  test.setTimeout(600000);
  test.skip(!ADMIN_PASSWORD, "E2E_ADMIN_PASSWORD is required");
  await presetTheme(page, "light");
  await login(page, ADMIN_EMAIL, ADMIN_PASSWORD);

  const combos = [
    { name: "desktop-light", viewport: DESKTOP, theme: "light" as const },
    { name: "desktop-dark", viewport: DESKTOP, theme: "dark" as const },
    { name: "mobile-light", viewport: MOBILE, theme: "light" as const },
    { name: "mobile-dark", viewport: MOBILE, theme: "dark" as const },
  ];

  for (const combo of combos) {
    await page.setViewportSize(combo.viewport);
    await applyTheme(page, combo.theme);
    for (const route of SCREENSHOT_ROUTES) {
      await page.waitForTimeout(6000); // see pacing note in the routes sweep
      await page.goto(route);
      await page.waitForLoadState("networkidle").catch(() => undefined);
      await dismissToasts(page);
      const slug = route.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "root";
      await page.screenshot({
        path: test.info().outputPath("screenshots", `${slug}-${combo.name}.png`),
        fullPage: true,
      });
    }
  }
});

/**
 * The toggle must flip the .dark class on <html> (which the Daylight tokens
 * key off) and actually change the painted background — a class-only check
 * would pass even if the token wiring regressed. View Transitions animate
 * the flip, so poll with expect.poll instead of asserting immediately.
 */
test("theme switch toggles .dark and changes background", async ({ page }) => {
  test.skip(!ADMIN_PASSWORD, "E2E_ADMIN_PASSWORD is required");
  await presetTheme(page, "light");
  await login(page, ADMIN_EMAIL, ADMIN_PASSWORD);
  await dismissToasts(page);
  await applyTheme(page, "light");
  await page.reload();
  await page.waitForLoadState("networkidle").catch(() => undefined);

  const background = () =>
    page.evaluate(() => {
      // <main> is transparent — the painted ground is the shell div behind
      // it carrying bg-background-full. Measure that element's computed
      // background so the assertion proves the token flip reaches the
      // screen (a display:contents wrapper above it reports transparent).
      const el = document.querySelector('.bg-background-full') ?? document.body;
      return window.getComputedStyle(el).backgroundColor;
    });

  await expect
    .poll(async () => page.evaluate(() => document.documentElement.classList.contains("dark")))
    .toBe(false);
  const lightBackground = await background();

  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await expect
    .poll(async () => page.evaluate(() => document.documentElement.classList.contains("dark")))
    .toBe(true);
  await expect
    .poll(async () => background())
    .not.toBe(lightBackground);

  await page.getByRole("button", { name: "Switch to light theme" }).click();
  await expect
    .poll(async () => page.evaluate(() => document.documentElement.classList.contains("dark")))
    .toBe(false);
});

/**
 * Tenant sessions must not wander into the platform control plane
 * (MyHRMSAdmin is a separate surface — see AGENTS.md). Whatever the guard
 * does (redirect home, redirect to login, or a denied view), it must not
 * render the platform page to a tenant user or crash. Deliberately NOT a
 * hard console-error check: a denied API call legitimately returns 403 here.
 */
test("platform routes deny tenant sessions", async ({ page }) => {
  test.skip(!ADMIN_PASSWORD, "E2E_ADMIN_PASSWORD is required");
  await presetTheme(page, "light");
  await login(page, ADMIN_EMAIL, ADMIN_PASSWORD);

  await page.goto("/platform");
  await page.waitForLoadState("networkidle").catch(() => undefined);
  test.info().annotations.push({
    type: "visual-qa-platform",
    description: `tenant session on /platform landed on ${page.url()}`,
  });
  expect(page.url()).not.toContain("/platform/dashboard");
  await expect(page.locator("body")).toBeVisible();
});

/**
 * No session at all: protected tenant routes must bounce to /login. This
 * documents the denied state — the redirect IS the expected outcome, so it
 * runs without credentials in a fresh context that shares no storage.
 */
test("unauthenticated visits redirect to /login", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    for (const route of ["/employees", "/payroll"]) {
      await page.goto(route);
      await page.waitForLoadState("networkidle").catch(() => undefined);
      expect(page.url(), `${route} without a session`).toContain("/login");
      await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
    }
  } finally {
    await context.close();
  }
});