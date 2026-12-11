import {
  RiBookOpenLine,
  RiBriefcaseLine,
  RiBuilding2Line,
  RiCalendarCheckLine,
  RiDashboardLine,
  RiDatabase2Line,
  RiHeartPulseLine,
  RiKey2Line,
  RiRefreshLine,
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
      { href: "/servicedesk", label: "Service Desk", icon: RiQuestionAnswerLine, permission: PERMISSIONS.serviceDeskView, tenantOnly: true },
      { href: "/theme", label: "Theme", icon: RiPaletteLine, platformOnly: true },
      { href: "/settings", label: "Settings", icon: RiSettings3Line },
      { href: "/access", label: "Users", icon: RiKey2Line, permission: PERMISSIONS.accessManage },
      { href: "/platform", label: "Platform", icon: RiBuilding2Line, roles: ["super_admin"], platformOnly: true },
    ],
  },
];

/** Platform administration sidebar sections (control plane only). */
export const PLATFORM_SECTIONS: { label: string; items: NavItem[] }[] = [
  {
    label: "Overview",
    items: [
      { href: "/platform", label: "Control Center", icon: RiSettings3Line, roles: ["super_admin"], platformOnly: true },
      { href: "/platform/dashboard", label: "Dashboard", icon: RiDashboardLine, roles: ["super_admin"], platformOnly: true },
    ],
  },
  {
    label: "Tenant Management",
    items: [
      { href: "/platform/organizations", label: "All Organizations", icon: RiBuilding2Line, roles: ["super_admin"], platformOnly: true },
      { href: "/platform/organizations/new", label: "Create Organization", icon: RiBuilding2Line, roles: ["super_admin"], platformOnly: true },
    ],
  },
  {
    label: "Infrastructure",
    items: [
      { href: "/platform/infrastructure", label: "Database Servers", icon: RiDatabase2Line, roles: ["super_admin"], platformOnly: true },
      { href: "/platform/infrastructure/jobs", label: "Provisioning Jobs", icon: RiRefreshLine, roles: ["super_admin"], platformOnly: true },
      { href: "/platform/infrastructure/migrations", label: "Database Migrations", icon: RiRefreshLine, roles: ["super_admin"], platformOnly: true },
    ],
  },
  {
    label: "Subscriptions & Billing",
    items: [
      { href: "/platform/billing", label: "Billing & Subscriptions", icon: RiMoneyDollarCircleLine, roles: ["super_admin"], platformOnly: true },
    ],
  },
  {
    label: "Product & Modules",
    items: [
      { href: "/platform/modules", label: "Modules & Assignments", icon: RiMoneyRupeeCircleLine, roles: ["super_admin"], platformOnly: true },
    ],
  },
  {
    label: "Monitoring & Operations",
    items: [
      { href: "/platform/monitoring", label: "Service Health", icon: RiHeartPulseLine, roles: ["super_admin"], platformOnly: true },
    ],
  },
  {
    label: "Security & Compliance",
    items: [
      { href: "/platform/security", label: "Security & Audit", icon: RiKey2Line, roles: ["super_admin"], platformOnly: true },
    ],
  },
  {
    label: "Support Management",
    items: [
      { href: "/platform/support", label: "Support Tickets", icon: RiQuestionAnswerLine, roles: ["super_admin"], platformOnly: true },
      { href: "/platform/support/access-grants", label: "Access Grants", icon: RiKey2Line, roles: ["super_admin"], platformOnly: true },
    ],
  },
  {
    label: "Platform Settings",
    items: [
      { href: "/platform/settings", label: "Settings", icon: RiSettings3Line, roles: ["super_admin"], platformOnly: true },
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

// The two workspaces use independent sidebars: the platform operator sees the
// SaaS console; customer workspaces see their HR modules.
export function visibleSectionsForWorkspace(
  permissions: readonly string[],
  roles: readonly string[],
  tenantSlug: string | undefined,
) {
  return isPlatformWorkspace(tenantSlug)
    ? PLATFORM_SECTIONS.map((section) => ({
        ...section,
        items: section.items.filter(
          (item) =>
            (!item.permission || hasPermission(permissions, item.permission)) &&
            (!item.roles || item.roles.some((role) => roles.includes(role))) &&
            (!item.platformOnly || isPlatformWorkspace(tenantSlug)) &&
            (!item.tenantOnly || !isPlatformWorkspace(tenantSlug)),
        ),
      })).filter((section) => section.items.length > 0)
    : visibleSections(permissions, roles, tenantSlug);
}
