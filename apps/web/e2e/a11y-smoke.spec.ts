import { expect, test } from "@playwright/test";

/**
 * Lightweight accessibility smoke checks on public pages.
 * Runs against the live local stack (same prerequisites as workflow.spec.ts).
 */
test("login page has accessible form controls and landmarks", async ({ page }) => {
  await page.goto("/login");

  await expect(page.getByRole("heading", { name: /sign in/i })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Workspace" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Work email" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Password" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();

  // Basic document semantics.
  await expect(page.locator("main")).toBeVisible();
  const unnamedButtons = page.locator("button:not([aria-label]):not([aria-labelledby])");
  const count = await unnamedButtons.count();
  // Buttons may have text content; ensure no empty unnamed buttons exist.
  for (let i = 0; i < count; i++) {
    const text = (await unnamedButtons.nth(i).innerText()).trim();
    const title = await unnamedButtons.nth(i).getAttribute("title");
    expect(text.length > 0 || Boolean(title), `button ${i} has no accessible name`).toBe(true);
  }
});
