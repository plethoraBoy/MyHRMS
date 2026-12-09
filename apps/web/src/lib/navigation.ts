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
  /** Only the SaaS operator's workspace (tenant slug "platform"). */
  platformOnly?: boolean;
  /** Customer HR functionality; the platform operator manages tenants, not HR records. */
  tenantOnly?: boolean;
}

// Hick's Law / Miller's Law: navigable in chunks of <=4, most-used first
// (Serial Position Effect puts Overview first and system settings last).
export const NAV_SECTIONS: { label: string; items: NavItem[] }[] = [
  {
    label: "People",
    items: [
      { href: "/", label: "Overview", icon: RiDashboardLine },
      { href: "/employees", label: "Employees", icon: RiTeamLine, permission: PERMISSIONS.employeeView, tenantOnly: true },
      { href: "/onboarding", label: "Onboarding", icon: RiUserAddLine, permission: PERMISSIONS.onboardingView, tenantOnly: true },
      { href: "/recruitment", label: "Recruitment", icon: RiBriefcaseLine, permission: PERMISSIONS.recruitmentView, tenantOnly: true },
    ],
  },
  {
    label: "Work",
    items: [
      { href: "/attendance", label: "Attendance", icon: RiTimeLine, permission: PERMISSIONS.attendanceView, tenantOnly: true },
      { href: "/leave", label: "Leave", icon: RiCalendarCheckLine, permission: PERMISSIONS.leaveView, tenantOnly: true },
      { href: "/performance", label: "Performance", icon: RiUserStarLine, permission: PERMISSIONS.performanceView, tenantOnly: true },
      { href: "/learning", label: "Learning", icon: RiBookOpenLine, permission: PERMISSIONS.learningView, tenantOnly: true },
    ],
  },
  {
    label: "Finance",
    items: [
      { href: "/payroll", label: "Payroll", icon: RiMoneyRupeeCircleLine, permission: PERMISSIONS.payrollView, tenantOnly: true },
      { href: "/expenses", label: "Expenses", icon: RiMoneyDollarCircleLine, permission: PERMISSIONS.expenseView, tenantOnly: true },
    ],
  },
  {
    label: "Workspace",
    items: [
      { href: "/servicedesk", label: "Service desk", icon: RiQuestionAnswerLine, permission: PERMISSIONS.serviceDeskView, tenantOnly: true },
      { href: "/theme", label: "Theme", icon: RiPaletteLine, platformOnly: true },
      { href: "/settings", label: "Settings", icon: RiSettings3Line },
      { href: "/access", label: "Users", icon: RiKey2Line, permission: PERMISSIONS.accessManage },
      { href: "/platform", label: "Platform", icon: RiBuilding2Line, roles: ["super_admin"], platformOnly: true },
    ],
  },
];

export const NAV = NAV_SECTIONS.flatMap((section) => section.items);

/** The SaaS operator's workspace. Everything platform-level is gated on it. */
export const PLATFORM_TENANT_SLUG = "platform";

export function isPlatformWorkspace(tenantSlug: string | undefined): boolean {
  return tenantSlug === PLATFORM_TENANT_SLUG;
}

export function visibleSections(
  permissions: readonly string[],
  roles: readonly string[],
  tenantSlug: string | undefined,
) {
  return NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter(
      (item) =>
        (!item.permission || hasPermission(permissions, item.permission)) &&
        (!item.roles || item.roles.some((role) => roles.includes(role))) &&
        (!item.platformOnly || isPlatformWorkspace(tenantSlug)) &&
        (!item.tenantOnly || !isPlatformWorkspace(tenantSlug)),
    ),
  })).filter((section) => section.items.length > 0);
}

/** Customer HR pages the platform operator must not use. */
export function requiresTenantWorkspace(pathname: string): boolean {
  return NAV.some(
    (item) =>
      item.tenantOnly &&
      (pathname === item.href || pathname.startsWith(`${item.href}/`)),
  );
}

/** Pages the signed-in user may open; everything else redirects to the overview. */
export function requiredPermission(pathname: string): string | undefined {
  if (pathname.startsWith("/users")) return PERMISSIONS.accessManage;
  if (pathname.startsWith("/platform") || pathname.startsWith("/theme")) return undefined;
  return NAV.find((item) => item.href !== "/" && pathname.startsWith(item.href))?.permission;
}

/** Role-gated pages (platform administration). The API checks the same role. */
export function requiredRole(pathname: string): string | undefined {
  if (pathname.startsWith("/platform")) return "super_admin";
  return undefined;
}

/** Platform-only pages: the theme designer and the platform console. */
export function requiresPlatformWorkspace(pathname: string): boolean {
  return pathname.startsWith("/platform") || pathname.startsWith("/theme");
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

