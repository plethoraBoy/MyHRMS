import {
  RiApps2Line,
  RiBookOpenLine,
  RiBriefcaseLine,
  RiBuilding2Line,
  RiBarChartLine,
  RiCalendarCheckLine,
  RiCheckDoubleLine,
  RiKanbanView,
  RiCalendarLine,
  RiComputerLine,
  RiMessage3Line,
  RiFlowChart,
  RiInputField,
  RiDashboardLine,
  RiDatabase2Line,
  RiFileTextLine,
  RiFlightTakeoffLine,
  RiHeartPulseLine,
  RiKey2Line,
  RiMoneyDollarCircleLine,
  RiMoneyRupeeCircleLine,
  RiPaletteLine,
  RiQuestionAnswerLine,
  RiSettings3Line,
  RiShieldKeyholeLine,
  RiTeamLine,
  RiTimeLine,
  RiUserAddLine,
  RiUserStarLine,
  RiUserHeartLine,
  RiOrganizationChart,
  RiSave3Line,
  RiPriceTag3Line,
  RiBillLine,
  RiHistoryLine,
  RiGitBranchLine,
  RiExchangeLine,
} from "@remixicon/react";

import { hasPermission, PERMISSIONS } from "@workspace/shared/permissions";

export interface NavItem {
  href: string;
  label: string;
  icon: typeof RiDashboardLine;
  /** Omitted = every signed-in user. Server enforces the same code on the API. */
  permission?: string;
  /** Omitted = every role. Used for platform-only and HR-management pages
   * (plain employees hold the view permission but must not see them). */
  roles?: string[];
  /** Only the SaaS operator's workspace (tenant slug "platform"). */
  platformOnly?: boolean;
  /** Customer HR functionality; the platform operator manages tenants, not HR records. */
  tenantOnly?: boolean;
}

/** Roles that manage people/workforce data; plain employees never see HR pages. */
const HR_MANAGER_ROLES = ["super_admin", "tenant_admin", "hr_manager", "hr_executive", "manager"];

// Hick's Law / Miller's Law: navigable in chunks of <=4, most-used first
// (Serial Position Effect puts Overview first and system settings last).
export const NAV_SECTIONS: { label: string; items: NavItem[] }[] = [
  {
    label: "People",
    items: [
      { href: "/", label: "Overview", icon: RiDashboardLine },
      { href: "/employees", label: "Employees", icon: RiTeamLine, permission: PERMISSIONS.employeeView, roles: HR_MANAGER_ROLES, tenantOnly: true },
      { href: "/onboarding", label: "Onboarding", icon: RiUserAddLine, permission: PERMISSIONS.onboardingView, roles: HR_MANAGER_ROLES, tenantOnly: true },
      { href: "/recruitment", label: "Recruitment", icon: RiBriefcaseLine, permission: PERMISSIONS.recruitmentView, tenantOnly: true },
      { href: "/workforce", label: "Workforce Planning", icon: RiOrganizationChart, permission: PERMISSIONS.workforceView, tenantOnly: true },
    ],
  },
  {
    label: "Work",
    items: [
      { href: "/attendance", label: "Attendance", icon: RiTimeLine, permission: PERMISSIONS.attendanceView, tenantOnly: true },
      { href: "/leave", label: "Leave", icon: RiCalendarCheckLine, permission: PERMISSIONS.leaveView, tenantOnly: true },
      { href: "/approvals", label: "Approvals", icon: RiCheckDoubleLine, permission: PERMISSIONS.leaveApprove, tenantOnly: true },
      { href: "/projects", label: "Projects", icon: RiKanbanView, permission: PERMISSIONS.projectsView, tenantOnly: true },
      { href: "/calendar", label: "Calendar", icon: RiCalendarLine, permission: PERMISSIONS.leaveView, tenantOnly: true },
      { href: "/performance", label: "Performance", icon: RiUserStarLine, permission: PERMISSIONS.performanceView, tenantOnly: true },
      { href: "/learning", label: "Learning", icon: RiBookOpenLine, permission: PERMISSIONS.learningView, tenantOnly: true },
      { href: "/engagement", label: "Engagement", icon: RiUserHeartLine, permission: PERMISSIONS.engagementView, tenantOnly: true },
    ],
  },
  {
    label: "Finance",
    items: [
      { href: "/payroll", label: "Payroll", icon: RiMoneyRupeeCircleLine, permission: PERMISSIONS.payrollView, tenantOnly: true },
      { href: "/expenses", label: "Expenses", icon: RiMoneyDollarCircleLine, permission: PERMISSIONS.expenseView, tenantOnly: true },
      { href: "/travel", label: "Travel", icon: RiFlightTakeoffLine, permission: PERMISSIONS.expenseView, tenantOnly: true },
      { href: "/benefits", label: "Benefits", icon: RiHeartPulseLine, permission: PERMISSIONS.benefitsView, tenantOnly: true },
    ],
  },
  {
    label: "Workspace",
    items: [
      { href: "/servicedesk", label: "Service Desk", icon: RiQuestionAnswerLine, permission: PERMISSIONS.serviceDeskView, tenantOnly: true },
      { href: "/connect", label: "Connect", icon: RiMessage3Line, permission: PERMISSIONS.connectUse, tenantOnly: true },
      { href: "/assets", label: "Assets", icon: RiComputerLine, permission: PERMISSIONS.assetView, tenantOnly: true },
      { href: "/documents", label: "Documents", icon: RiFileTextLine, permission: PERMISSIONS.documentsView, tenantOnly: true },
      { href: "/forms", label: "Forms", icon: RiInputField, permission: PERMISSIONS.documentsView, tenantOnly: true },
      { href: "/reports", label: "Reports", icon: RiBarChartLine, permission: PERMISSIONS.reportsExport, tenantOnly: true },
      { href: "/workflows", label: "Workflows", icon: RiFlowChart, permission: PERMISSIONS.documentsView, roles: HR_MANAGER_ROLES, tenantOnly: true },
      { href: "/posh", label: "POSH Cases", icon: RiShieldKeyholeLine, permission: PERMISSIONS.poshView, tenantOnly: true },
      { href: "/theme", label: "Theme", icon: RiPaletteLine, platformOnly: true },
      { href: "/settings", label: "Settings", icon: RiSettings3Line },
      { href: "/settings/modules", label: "Modules & Add-ons", icon: RiApps2Line, permission: PERMISSIONS.organizationManage, tenantOnly: true },
      { href: "/access", label: "Users", icon: RiKey2Line, permission: PERMISSIONS.accessManage },
    ],
  },
];

/** Platform administration sidebar sections (control plane only), A–J. */
export const PLATFORM_SECTIONS: { label: string; items: NavItem[] }[] = [
  {
    label: "Overview",
    items: [
      { href: "/platform", label: "Dashboard", icon: RiDashboardLine, roles: ["super_admin"], platformOnly: true },
    ],
  },
  {
    label: "Tenant Management",
    items: [
      { href: "/platform/organizations", label: "All Organizations", icon: RiBuilding2Line, roles: ["super_admin"], platformOnly: true },
      { href: "/platform/organizations?db_status=provisioning", label: "Tenant Onboarding", icon: RiUserAddLine, roles: ["super_admin"], platformOnly: true },
    ],
  },
  {
    label: "Infrastructure",
    items: [
      { href: "/platform/infrastructure", label: "Database Servers", icon: RiDatabase2Line, roles: ["super_admin"], platformOnly: true },
      { href: "/platform/infrastructure/jobs", label: "Provisioning Jobs", icon: RiExchangeLine, roles: ["super_admin"], platformOnly: true },
      { href: "/platform/infrastructure/migrations", label: "Database Migrations", icon: RiGitBranchLine, roles: ["super_admin"], platformOnly: true },
      { href: "/platform/infrastructure/backups", label: "Backup & Recovery", icon: RiSave3Line, roles: ["super_admin"], platformOnly: true },
    ],
  },
  {
    label: "Billing & Subscriptions",
    items: [
      { href: "/platform/billing", label: "Subscriptions & Plans", icon: RiBillLine, roles: ["super_admin"], platformOnly: true },
      { href: "/platform/billing/invoices", label: "Invoices & Payments", icon: RiFileTextLine, roles: ["super_admin"], platformOnly: true },
      { href: "/platform/billing/usage", label: "Usage & Consumption", icon: RiBarChartLine, roles: ["super_admin"], platformOnly: true },
      { href: "/platform/billing/plans", label: "Pricing & Add-ons", icon: RiPriceTag3Line, roles: ["super_admin"], platformOnly: true },
    ],
  },
  {
    label: "Product & Modules",
    items: [
      { href: "/platform/modules", label: "Modules & Studio", icon: RiApps2Line, roles: ["super_admin"], platformOnly: true },
    ],
  },
  {
    label: "Platform Administration",
    items: [
      { href: "/platform/admin", label: "Administrators & Roles", icon: RiShieldKeyholeLine, roles: ["super_admin"], platformOnly: true },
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
      { href: "/platform/support/activity", label: "Support Activity", icon: RiHistoryLine, roles: ["super_admin"], platformOnly: true },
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

/** The SaaS operator's workspace. Everything platform-level is gated on it.
 * Must match PLATFORM_TENANT_SLUG on the backend (org service env). */
export const PLATFORM_TENANT_SLUG = process.env.NEXT_PUBLIC_PLATFORM_TENANT_SLUG || "platform";

export function isPlatformWorkspace(tenantSlug: string | undefined): boolean {
  return tenantSlug === PLATFORM_TENANT_SLUG;
}

/** Display name for the signed-in workspace ("dorcas-hrms" → "Dorcas Hrms"). */
export function workspaceName(tenantSlug: string | undefined): string {
  if (!tenantSlug || isPlatformWorkspace(tenantSlug)) return "MyHRMSAdmin";
  return tenantSlug
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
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
// SaaS console; customer workspaces see their HR modules. While a support
// grant preview is active, the operator browses the tenant's menus instead,
// filtered by the preview role's permissions.
export function visibleSectionsForWorkspace(
  permissions: readonly string[],
  roles: readonly string[],
  tenantSlug: string | undefined,
  previewPermissions?: readonly string[],
) {
  if (previewPermissions) {
    return NAV_SECTIONS.map((section) => ({
      ...section,
      items: section.items.filter(
        (item) =>
          !item.platformOnly &&
          (!item.permission || hasPermission(previewPermissions, item.permission)),
      ),
    })).filter((section) => section.items.length > 0);
  }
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
