/** Human-readable page title for the breadcrumb; longest matching prefix wins. */
const TITLES: Array<[prefix: string, title: string]> = [
  ["/employees", "Employees"],
  ["/onboarding", "Onboarding"],
  ["/recruitment", "Recruitment"],
  ["/attendance", "Attendance"],
  ["/performance", "Performance"],
  ["/learning", "Learning"],
  ["/leave", "Leave"],
  ["/calendar", "Calendar"],
  ["/payroll", "Payroll"],
  ["/expenses", "Expenses"],
  ["/servicedesk", "Service Desk"],
  ["/assets", "Assets"],
  ["/workforce", "Workforce Planning"],
  ["/engagement", "Engagement"],
  ["/benefits", "Benefits"],
  ["/documents", "Documents"],
  ["/posh", "POSH Cases"],
  ["/forms", "Forms"],
  ["/reports", "Reports"],
  ["/workflows", "Workflows"],
  ["/travel", "Travel"],
  ["/notifications", "Notifications"],
  ["/access", "Users"],
  ["/platform", "Platform"],
  ["/theme", "Theme"],
  ["/settings/modules", "Modules & Add-ons"],
  ["/settings", "Settings"],
];

export function titleFor(pathname: string): string {
  return TITLES.find(([prefix]) => pathname.startsWith(prefix))?.[1] ?? "Overview";
}
