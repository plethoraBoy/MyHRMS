/** Human-readable page title for the breadcrumb; longest matching prefix wins. */
const TITLES: Array<[prefix: string, title: string]> = [
  ["/employees", "Employees"],
  ["/onboarding", "Onboarding"],
  ["/recruitment", "Recruitment"],
  ["/attendance", "Attendance"],
  ["/performance", "Performance"],
  ["/learning", "Learning"],
  ["/leave", "Leave"],
  ["/payroll", "Payroll"],
  ["/expenses", "Expenses"],
  ["/servicedesk", "Service Desk"],
  ["/notifications", "Notifications"],
  ["/access", "Users"],
  ["/platform", "Platform"],
  ["/theme", "Theme"],
  ["/settings", "Settings"],
];

export function titleFor(pathname: string): string {
  return TITLES.find(([prefix]) => pathname.startsWith(prefix))?.[1] ?? "Overview";
}
