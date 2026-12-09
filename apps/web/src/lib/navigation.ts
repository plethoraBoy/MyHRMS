import {
  RiBookOpenLine,
  RiBriefcaseLine,
  RiBuilding2Line,
  RiCalendarCheckLine,
  RiDashboardLine,
  RiKey2Line,
  RiMoneyDollarCircleLine,
  RiMoneyRupeeCircleLine,
  RiPaletteLine,
  RiQuestionAnswerLine,
  RiSettings3Line,
  RiTeamLine,
  RiTimeLine,
  RiUserAddLine,
  RiUserStarLine,
} from "@remixicon/react";

import { hasPermission, PERMISSIONS } from "@workspace/shared/permissions";

export interface NavItem {
  href: string;
  label: string;
  icon: typeof RiDashboardLine;
  /** Omitted = every signed-in user. Server enforces the same code on the API. */
  permission?: string;
  /** Omitted = every role. Used for platform-only pages the API also guards. */
  roles?: string[];
}

// Hick's Law / Miller's Law: navigable in chunks of <=4, most-used first
// (Serial Position Effect puts Overview first and system settings last).
export const NAV_SECTIONS: { label: string; items: NavItem[] }[] = [
  {
    label: "People",
    items: [
      { href: "/", label: "Overview", icon: RiDashboardLine },
      { href: "/employees", label: "Employees", icon: RiTeamLine, permission: PERMISSIONS.employeeView },
      { href: "/onboarding", label: "Onboarding", icon: RiUserAddLine, permission: PERMISSIONS.onboardingView },
      { href: "/recruitment", label: "Recruitment", icon: RiBriefcaseLine, permission: PERMISSIONS.recruitmentView },
    ],
  },
  {
    label: "Work",
    items: [
      { href: "/attendance", label: "Attendance", icon: RiTimeLine, permission: PERMISSIONS.attendanceView },
      { href: "/leave", label: "Leave", icon: RiCalendarCheckLine, permission: PERMISSIONS.leaveView },
      { href: "/performance", label: "Performance", icon: RiUserStarLine, permission: PERMISSIONS.performanceView },
      { href: "/learning", label: "Learning", icon: RiBookOpenLine, permission: PERMISSIONS.learningView },
    ],
  },
  {
    label: "Finance",
    items: [
      { href: "/payroll", label: "Payroll", icon: RiMoneyRupeeCircleLine, permission: PERMISSIONS.payrollView },
      { href: "/expenses", label: "Expenses", icon: RiMoneyDollarCircleLine, permission: PERMISSIONS.expenseView },
    ],
  },
  {
    label: "Workspace",
    items: [
      { href: "/servicedesk", label: "Service desk", icon: RiQuestionAnswerLine, permission: PERMISSIONS.serviceDeskView },
      { href: "/theme", label: "Theme", icon: RiPaletteLine, permission: PERMISSIONS.accessManage },
      { href: "/settings", label: "Settings", icon: RiSettings3Line },
      { href: "/access", label: "Users", icon: RiKey2Line, permission: PERMISSIONS.accessManage },
      { href: "/platform", label: "Platform", icon: RiBuilding2Line, roles: ["super_admin"] },
    ],
  },
];

export const NAV = NAV_SECTIONS.flatMap((section) => section.items);

export function visibleSections(permissions: readonly string[], roles: readonly string[]) {
  return NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter(
      (item) =>
        (!item.permission || hasPermission(permissions, item.permission)) &&
        (!item.roles || item.roles.some((role) => roles.includes(role))),
    ),
  })).filter((section) => section.items.length > 0);
}

/** Pages the signed-in user may open; everything else redirects to the overview. */
export function requiredPermission(pathname: string): string | undefined {
  if (pathname.startsWith("/users")) return PERMISSIONS.accessManage;
  if (pathname.startsWith("/platform")) return undefined;
  return NAV.find((item) => item.href !== "/" && pathname.startsWith(item.href))?.permission;
}

/** Role-gated pages (platform administration). The API checks the same role. */
export function requiredRole(pathname: string): string | undefined {
  if (pathname.startsWith("/platform")) return "super_admin";
  return undefined;
}

export function titleFor(pathname: string): string {
  if (pathname.startsWith("/employees")) return "Employees";
  if (pathname.startsWith("/onboarding")) return "Onboarding";
  if (pathname.startsWith("/recruitment")) return "Recruitment";
  if (pathname.startsWith("/attendance")) return "Attendance";
  if (pathname.startsWith("/performance")) return "Performance";
  if (pathname.startsWith("/learning")) return "Learning";
  if (pathname.startsWith("/leave")) return "Leave";
  if (pathname.startsWith("/payroll")) return "Payroll";
  if (pathname.startsWith("/expenses")) return "Expenses";
  if (pathname.startsWith("/servicedesk")) return "Service desk";
  if (pathname.startsWith("/notifications")) return "Notifications";
  if (pathname.startsWith("/access")) return "Users";
  if (pathname.startsWith("/platform")) return "Platform";
  if (pathname.startsWith("/theme")) return "Theme";
  if (pathname.startsWith("/settings")) return "Settings";
  return "Overview";
}

