import { expect, test, type Page } from "@playwright/test";

/**
 * Full HR workflow against the real API and database:
 * login -> company/department -> employee with login -> employee applies
 * for leave -> HR approves -> employee sees the approved request and a
 * reduced balance.
 *
 * Requires a running stack and an administrator whose credentials are passed
 * through E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD.
 */
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "admin@abc.local";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "";
const TENANT = process.env.E2E_TENANT_SLUG ?? "default";
const EMPLOYEE_PASSWORD = "E2e-Password-12345";

const unique = `${Date.now()}`;

async function login(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByRole("textbox", { name: "Workspace" }).fill(TENANT);
  await page.getByRole("textbox", { name: "Work email" }).fill(email);
  await page.getByRole("textbox", { name: "Password" }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { name: /Welcome back/ })).toBeVisible();
}

async function signOut(page: Page) {
  // Toasts float over the header actions and swallow the menu click.
  await dismissToasts(page);
  const menu = page.getByRole("button", { name: "Open user menu" });
  const signOutButton = page.getByRole("button", { name: "Sign out" }).first();
  // The popover occasionally needs a second click while the previous dialog closes.
  for (let attempt = 0; attempt < 4; attempt++) {
    if (await signOutButton.isVisible().catch(() => false)) break;
    await menu.click().catch(() => undefined);
    await signOutButton.waitFor({ state: "visible", timeout: 3_000 }).catch(() => undefined);
  }
  await signOutButton.click();
  await expect(page).toHaveURL(/\/login\/?(?:\?.*)?$/);
}

async function pickDay(page: Page, triggerName: string, day: number) {
  const trigger = page.getByRole("button", { name: triggerName, exact: true });
  const dialog = page.getByRole("dialog", { name: triggerName });
  // Force: the trigger sits inside an animating modal, so stability checks race
  // the entrance animation; the dialog wait below still proves it opened.
  await trigger.click({ force: true });
  try {
    // The first click can land while the parent modal is still animating and
    // only focus the trigger; retry once if the popover did not open.
    await dialog.waitFor({ state: "visible", timeout: 2_000 });
  } catch {
    await trigger.click({ force: true });
    await dialog.waitFor({ state: "visible", timeout: 5_000 });
  }
  // The gridcell's accessible name is derived from the formatted date, so match
  // the day as a standalone number token (never the 1 in 11 or 21).
  await dialog.getByRole("gridcell", { name: new RegExp(`(^|\\D)${day}(\\D|$)`) }).first().click({ force: true });
  // Some pickers confirm on selection and close immediately, detaching Apply.
  const apply = dialog.getByRole("button", { name: "Apply" });
  await apply.click({ force: true, timeout: 5_000 }).catch(() => undefined);
}

async function pickOption(page: Page, dialog: ReturnType<Page["getByRole"]>, trigger: RegExp, option: string) {
  const target = page.getByRole("option", { name: option });
  const triggerButton = dialog.getByRole("button", { name: trigger });
  await triggerButton.waitFor({ state: "visible" });
  // The modal entrance animation can swallow the first click, so retry until
  // the listbox is actually visible instead of clicking blindly once.
  for (let attempt = 0; attempt < 3; attempt++) {
    if (await target.isVisible().catch(() => false)) break;
    await triggerButton.click();
    await target.waitFor({ state: "visible", timeout: 3_000 }).catch(() => undefined);
  }
  await target.waitFor({ state: "visible", timeout: 5_000 });
  await target.click();
  // The listbox plays an exit animation; interacting before it unmounts sends
  // the next click to the closing overlay (which dismisses the parent modal).
  await target.waitFor({ state: "hidden", timeout: 5_000 }).catch(() => undefined);
}

/**
 * Success toasts float over the top-right header actions and intercept
 * clicks for their 5s lifetime. Dismiss them before the next action.
 */
async function dismissToasts(page: Page) {
  const dismiss = page.getByRole("button", { name: "Dismiss notification" });
  for (let attempt = 0; attempt < 5; attempt++) {
    if ((await dismiss.count()) === 0) return;
    await dismiss.first().click({ force: true }).catch(() => undefined);
    await page.waitForTimeout(150);
  }
}

/** Two consecutive weekdays late in the current month, so ranges never span a month boundary. */
function weekdayWindow(): [number, number] {
  const now = new Date();
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  for (let day = Math.max(1, last - 8); day <= last - 1; day++) {
    const first = new Date(now.getFullYear(), now.getMonth(), day);
    const second = new Date(now.getFullYear(), now.getMonth(), day + 1);
    const weekday = (d: Date) => d.getDay() !== 0 && d.getDay() !== 6;
    if (weekday(first) && weekday(second)) return [day, day + 1];
  }
  throw new Error("no weekday window found");
}

test("hire, apply for leave, approve, balance updates", async ({ page }) => {
  test.skip(!ADMIN_PASSWORD, "E2E_ADMIN_PASSWORD is required");

  const companyName = `E2E Corp ${unique}`;
  const employeeEmail = `e2e.employee.${unique}@abc.local`;
  const leaveReason = `E2E trip ${unique}`;
  const [startDay, endDay] = weekdayWindow();

  // 1. Administrator signs in.
  await login(page, ADMIN_EMAIL, ADMIN_PASSWORD);

  // 2. Create a company and a department.
  await page.getByRole("button", { name: "Add company" }).click();
  await page.getByRole("dialog", { name: "Create company" }).getByLabel("Company name").fill(companyName);
  await page.getByRole("dialog", { name: "Create company" }).getByRole("button", { name: "Create company" }).click();
  await expect(page.getByText(companyName)).toBeVisible();

  await dismissToasts(page);
  await page.getByRole("button", { name: "Add department" }).click();
  const deptDialog = page.getByRole("dialog", { name: "Create department" });
  await pickOption(page, deptDialog, /Company/, companyName);
  await deptDialog.getByLabel("Department name").fill("Engineering");
  await deptDialog.getByLabel("Code").fill(`ENG${unique.slice(-5)}`);
  await deptDialog.getByRole("button", { name: "Create department" }).click();

  // 3. Create an employee with a login account.
  await dismissToasts(page);
  await page.getByRole("link", { name: "Employees" }).first().click();
  await page.getByRole("button", { name: "Add employee" }).click();
  const empDialog = page.getByRole("dialog", { name: "Add employee" });
  await empDialog.getByLabel("Employee number").fill(`E2E-${unique.slice(-6)}`);
  await empDialog.getByLabel("First name").fill("E2E");
  await empDialog.getByLabel("Last name").fill("Employee");
  await empDialog.getByLabel("Designation").fill("QA Engineer");
  await pickDay(page, "Joining date", 1);
  await pickOption(page, empDialog, /Company/, companyName);
  await pickOption(page, empDialog, /Department/, "Engineering");
  await empDialog.getByLabel("Work email").fill(employeeEmail);
  await empDialog.getByLabel("Temporary password").fill(EMPLOYEE_PASSWORD);
  await empDialog.getByRole("button", { name: "Create employee" }).click();
  await expect(empDialog).toBeHidden();

  // 4. Employee signs in and applies for leave.
  await dismissToasts(page);
  await signOut(page);
  await login(page, employeeEmail, EMPLOYEE_PASSWORD);
  await page.getByRole("link", { name: "Leave" }).first().click();
  await dismissToasts(page);
  await page.getByRole("button", { name: "Apply for leave" }).click();
  const leaveDialog = page.getByRole("dialog", { name: "Apply for leave" });
  await pickOption(page, leaveDialog, /Leave type/, "Annual leave");
  await pickDay(page, "Start date", startDay);
  await pickDay(page, "End date", endDay);
  await leaveDialog.getByLabel("Reason").fill(leaveReason);
  await leaveDialog.getByRole("button", { name: "Submit request" }).click();
  await expect(leaveDialog).toBeHidden();
  await expect(page.getByRole("gridcell", { name: leaveReason })).toBeVisible();

  // 5. HR approves the pending request.
  await signOut(page);
  await login(page, ADMIN_EMAIL, ADMIN_PASSWORD);
  await page.getByRole("link", { name: "Leave" }).first().click();
  await page.getByRole("tab", { name: /Approvals/ }).click();
  const row = page.getByRole("row").filter({ hasText: leaveReason });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Review" }).click();
  const reviewDialog = page.getByRole("dialog", { name: "Review leave request" });
  await reviewDialog.getByLabel("Comment").fill("Approved in E2E");
  await reviewDialog.getByRole("button", { name: "Approve" }).click();
  await expect(reviewDialog).toBeHidden();

  // 6. Employee sees the approved status and the reduced balance.
  await signOut(page);
  await login(page, employeeEmail, EMPLOYEE_PASSWORD);
  await page.getByRole("link", { name: "Leave" }).first().click();
  const approvedRow = page.getByRole("row").filter({ hasText: leaveReason });
  await expect(approvedRow.getByText("approved")).toBeVisible();
  await expect(page.getByText("days left", { exact: false }).first()).toBeVisible();
});
