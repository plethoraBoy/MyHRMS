import {
  RiAlertLine,
  RiApps2Line,
  RiBarChartLine,
  RiBillLine,
  RiBookOpenLine,
  RiBriefcaseLine,
  RiBuilding2Line,
  RiCalendarCheckLine,
  RiCalendarLine,
  RiCapsuleLine,
  RiCheckDoubleLine,
  RiClipboardLine,
  RiColumnChartLine,
  RiComputerLine,
  RiDashboardLine,
  RiDatabase2Line,
  RiExchangeLine,
  RiFileList3Line,
  RiFileTextLine,
  RiFlagLine,
  RiFlaskLine,
  RiFlightTakeoffLine,
  RiFlowChart,
  RiGiftLine,
  RiGitBranchLine,
  RiGraduationCapLine,
  RiHeartHandshakeLine,
  RiHeartPulseLine,
  RiHistogramLine,
  RiHistoryLine,
  RiHourglassLine,
  RiInboxLine,
  RiInputField,
  RiKanbanView,
  RiKey2Line,
  RiLineChartLine,
  RiLockLine,
  RiLockPasswordLine,
  RiLoginBoxLine,
  RiMessage3Line,
  RiMoneyDollarCircleLine,
  RiMoneyRupeeCircleLine,
  RiOrganizationChart,
  RiPriceTag3Line,
  RiQuestionAnswerLine,
  RiSave3Line,
  RiSchoolLine,
  RiSettings2Line,
  RiSettings3Line,
  RiShieldCheckLine,
  RiShieldKeyholeLine,
  RiShieldUserLine,
  RiStackLine,
  RiStethoscopeLine,
  RiTabletsLine,
  RiTeamLine,
  RiTentLine,
  RiTimeLine,
  RiUploadLine,
  RiUser3Line,
  RiUserAddLine,
  RiUserHeartLine,
  RiUserStarLine,
} from "@/lib/icons";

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
  /** Module code that must be enabled for the tenant (e.g. "school_health").
   * Checked against the tenant's enabled modules from the platform control plane. */
  module?: string;
  /** Restrict the page to specific tenant slugs (customer-specific surfaces). */
  tenantSlugs?: string[];
}

export interface NavSection {
  label: string;
  /** Outline icon for the top-level accordion row (tree-sidebar design). */
  icon?: NavItem["icon"];
  items: NavItem[];
}

/** Roles that manage people/workforce data; plain employees never see HR pages. */
const HR_MANAGER_ROLES = ["super_admin", "tenant_admin", "hr_manager", "hr_executive", "manager"];

// Grouped for scanability (small chunks, most-used first). Keep permissions/
// roles/module/tenant filters intact when moving items.
export const NAV_SECTIONS: NavSection[] = [
  {
    label: "",
    items: [
      { href: "/", label: "Overview", icon: RiDashboardLine },
    ],
  },
  {
    label: "People",
    icon: RiTeamLine,
    items: [
      { href: "/employees", label: "Employees", icon: RiTeamLine, permission: PERMISSIONS.employeeView, roles: HR_MANAGER_ROLES, tenantOnly: true },
      { href: "/onboarding", label: "Onboarding", icon: RiUserAddLine, permission: PERMISSIONS.onboardingView, roles: HR_MANAGER_ROLES, tenantOnly: true },
      { href: "/recruitment", label: "Recruitment", icon: RiBriefcaseLine, permission: PERMISSIONS.recruitmentView, tenantOnly: true },
      { href: "/workforce", label: "Workforce Planning", icon: RiOrganizationChart, permission: PERMISSIONS.workforceView, tenantOnly: true },
    ],
  },
  {
    label: "Time & Leave",
    icon: RiTimeLine,
    items: [
      { href: "/attendance", label: "Attendance", icon: RiTimeLine, permission: PERMISSIONS.attendanceView, tenantOnly: true },
      { href: "/leave", label: "Leave", icon: RiCalendarCheckLine, permission: PERMISSIONS.leaveView, tenantOnly: true },
      { href: "/approvals", label: "Approvals", icon: RiCheckDoubleLine, permission: PERMISSIONS.leaveApprove, tenantOnly: true },
      { href: "/calendar", label: "Calendar", icon: RiCalendarLine, permission: PERMISSIONS.leaveView, tenantOnly: true },
    ],
  },
  {
    label: "Work & Performance",
    icon: RiUserStarLine,
    items: [
      { href: "/projects", label: "Projects", icon: RiKanbanView, permission: PERMISSIONS.projectsView, tenantOnly: true },
      { href: "/performance", label: "Performance", icon: RiUserStarLine, permission: PERMISSIONS.performanceView, tenantOnly: true },
      { href: "/learning", label: "Learning", icon: RiBookOpenLine, permission: PERMISSIONS.learningView, tenantOnly: true },
      { href: "/engagement", label: "Engagement", icon: RiHeartHandshakeLine, permission: PERMISSIONS.engagementView, tenantOnly: true },
    ],
  },
  {
    label: "Finance",
    icon: RiMoneyDollarCircleLine,
    items: [
      { href: "/payroll", label: "Payroll", icon: RiMoneyRupeeCircleLine, permission: PERMISSIONS.payrollView, tenantOnly: true },
      { href: "/expenses", label: "Expenses", icon: RiMoneyDollarCircleLine, permission: PERMISSIONS.expenseView, tenantOnly: true },
      { href: "/travel", label: "Travel", icon: RiFlightTakeoffLine, permission: PERMISSIONS.expenseView, tenantOnly: true },
      { href: "/benefits", label: "Benefits", icon: RiGiftLine, permission: PERMISSIONS.benefitsView, tenantOnly: true },
    ],
  },
  {
    label: "Operations",
    icon: RiStackLine,
    items: [
      { href: "/assets", label: "Assets", icon: RiComputerLine, permission: PERMISSIONS.assetView, tenantOnly: true },
      { href: "/warehouse", label: "Warehouse", icon: RiStackLine, tenantOnly: true, tenantSlugs: ["dorcas"] },
      { href: "/health-samples", label: "Health Samples", icon: RiHeartPulseLine, tenantOnly: true, tenantSlugs: ["dorcas"] },
      { href: "/documents", label: "Documents", icon: RiFileTextLine, permission: PERMISSIONS.documentsView, tenantOnly: true },
      { href: "/forms", label: "Forms", icon: RiInputField, permission: PERMISSIONS.documentsView, tenantOnly: true },
    ],
  },
  {
    label: "Communication",
    icon: RiMessage3Line,
    items: [
      { href: "/connect", label: "Connect", icon: RiMessage3Line, permission: PERMISSIONS.connectUse, tenantOnly: true },
      { href: "/servicedesk", label: "Service Desk", icon: RiQuestionAnswerLine, permission: PERMISSIONS.serviceDeskView, tenantOnly: true },
      { href: "/crm", label: "CRM", icon: RiBriefcaseLine, tenantOnly: true },
    ],
  },
  {
    label: "Compliance & Reports",
    icon: RiShieldCheckLine,
    items: [
      { href: "/reports", label: "Reports", icon: RiBarChartLine, permission: PERMISSIONS.reportsExport, tenantOnly: true },
      { href: "/workflows", label: "Workflows", icon: RiFlowChart, permission: PERMISSIONS.documentsView, roles: HR_MANAGER_ROLES, tenantOnly: true },
      { href: "/posh", label: "POSH Cases", icon: RiShieldCheckLine, permission: PERMISSIONS.poshView, tenantOnly: true },
    ],
  },
  {
    label: "Administration",
    icon: RiSettings3Line,
    items: [
      { href: "/setup", label: "Setup", icon: RiFlagLine, permission: PERMISSIONS.organizationManage, tenantOnly: true },
      { href: "/settings", label: "Settings", icon: RiSettings3Line },
      { href: "/settings/modules", label: "Modules & Add-ons", icon: RiApps2Line, permission: PERMISSIONS.organizationManage, tenantOnly: true },
      { href: "/access", label: "Users", icon: RiKey2Line, permission: PERMISSIONS.accessManage },
    ],
  },
  // Dorcas Health, segregated into management groups. The empty first
  // label renders Dashboard ungrouped at the top (no group header).
  {
    label: "",
    items: [
      { href: "/my-work/dashboard", label: "Dashboard", icon: RiSchoolLine, permission: PERMISSIONS.schoolDashboardView, module: "school_health", tenantOnly: true },
    ],
  },
  {
    label: "Institution Management",
    icon: RiBuilding2Line,
    items: [
      { href: "/my-work/institutions", label: "Institutions", icon: RiBuilding2Line, permission: PERMISSIONS.schoolInstitutionsView, module: "school_health", tenantOnly: true },
      { href: "/my-work/academic-years", label: "Academic Years", icon: RiGraduationCapLine, permission: PERMISSIONS.schoolAcademicYearsView, module: "school_health", tenantOnly: true },
      { href: "/my-work/classes-sections", label: "Academic Structure", icon: RiStackLine, permission: PERMISSIONS.schoolAcademicStructureView, module: "school_health", tenantOnly: true },
    ],
  },
  {
    label: "Student Management",
    icon: RiUserHeartLine,
    items: [
      { href: "/my-work/students", label: "Students", icon: RiUserHeartLine, permission: PERMISSIONS.schoolStudentsView, module: "school_health", tenantOnly: true },
      { href: "/my-work/students/import", label: "Bulk Import", icon: RiUploadLine, permission: PERMISSIONS.schoolStudentsImport, module: "school_health", tenantOnly: true },
    ],
  },
  {
    label: "Health Management",
    icon: RiHeartPulseLine,
    items: [
      { href: "/my-work/health-camps", label: "Health Camps", icon: RiTentLine, permission: PERMISSIONS.schoolHealthCampsView, module: "school_health", tenantOnly: true },
      { href: "/my-work/health-assessments", label: "Health Assessments", icon: RiStethoscopeLine, permission: PERMISSIONS.schoolAssessmentsView, module: "school_health", tenantOnly: true },
    ],
  },
  {
    label: "Health Room",
    icon: RiClipboardLine,
    items: [
      { href: "/my-work/op-cases", label: "OP Cases", icon: RiClipboardLine, permission: PERMISSIONS.schoolOPCasesView, module: "school_health", tenantOnly: true },
      { href: "/my-work/complaints", label: "Complaint Master", icon: RiFileList3Line, permission: PERMISSIONS.schoolComplaintsView, module: "school_health", tenantOnly: true },
    ],
  },
  {
    label: "Medicine & Stock",
    icon: RiCapsuleLine,
    items: [
      { href: "/my-work/medicines", label: "Medicines", icon: RiCapsuleLine, permission: PERMISSIONS.schoolMedicinesView, module: "school_health", tenantOnly: true },
      { href: "/my-work/stock", label: "Stock", icon: RiFlaskLine, permission: PERMISSIONS.schoolStockView, module: "school_health", tenantOnly: true },
      { href: "/my-work/stock/low-stock", label: "Low Stock Alerts", icon: RiAlertLine, permission: PERMISSIONS.schoolStockView, module: "school_health", tenantOnly: true },
      { href: "/my-work/stock/expiry", label: "Expiry Alerts", icon: RiHourglassLine, permission: PERMISSIONS.schoolStockView, module: "school_health", tenantOnly: true },
    ],
  },
  {
    label: "Reports",
    icon: RiBarChartLine,
    items: [
      { href: "/my-work/reports/institution-types", label: "Institution Overview", icon: RiColumnChartLine, permission: PERMISSIONS.schoolReportsView, module: "school_health", tenantOnly: true },
      { href: "/my-work/reports/health-room", label: "Health Room Reports", icon: RiLineChartLine, permission: PERMISSIONS.schoolHealthRecordsView, module: "school_health", tenantOnly: true },
      { href: "/my-work/reports/health-camps", label: "Health Camp Reports", icon: RiHistogramLine, permission: PERMISSIONS.schoolHealthCampsView, module: "school_health", tenantOnly: true },
      { href: "/my-work/reports/medicines", label: "Medicine Reports", icon: RiTabletsLine, permission: PERMISSIONS.schoolMedicinesView, module: "school_health", tenantOnly: true },
    ],
  },
  {
    label: "Administration",
    icon: RiShieldUserLine,
    items: [
      { href: "/my-work/users", label: "Users", icon: RiUser3Line, permission: PERMISSIONS.schoolUsersManage, module: "school_health", tenantOnly: true },
      { href: "/my-work/roles", label: "Roles", icon: RiShieldKeyholeLine, permission: PERMISSIONS.schoolRolesManage, module: "school_health", tenantOnly: true },
      { href: "/my-work/permissions", label: "Permissions", icon: RiLockPasswordLine, permission: PERMISSIONS.schoolPermissionsManage, module: "school_health", tenantOnly: true },
      { href: "/my-work/audit-logs", label: "Audit Logs", icon: RiHistoryLine, permission: PERMISSIONS.schoolAuditView, module: "school_health", tenantOnly: true },
      { href: "/my-work/settings/organization", label: "Organization Settings", icon: RiSettings2Line, permission: PERMISSIONS.schoolSettingsManage, module: "school_health", tenantOnly: true },
    ],
  },
];

/** Platform administration sidebar sections (control plane only), A–J. */
export const PLATFORM_SECTIONS: NavSection[] = [
  {
    label: "Overview",
    icon: RiDashboardLine,
    items: [
      { href: "/platform", label: "Dashboard", icon: RiDashboardLine, roles: ["super_admin"], platformOnly: true },
    ],
  },
  {
    label: "Tenant Management",
    icon: RiBuilding2Line,
    items: [
      { href: "/platform/organizations", label: "All Organizations", icon: RiBuilding2Line, roles: ["super_admin"], platformOnly: true },
    ],
  },
  {
    label: "Infrastructure",
    icon: RiDatabase2Line,
    items: [
      { href: "/platform/infrastructure", label: "Database Servers", icon: RiDatabase2Line, roles: ["super_admin"], platformOnly: true },
      { href: "/platform/infrastructure/jobs", label: "Provisioning Jobs", icon: RiExchangeLine, roles: ["super_admin"], platformOnly: true },
      { href: "/platform/infrastructure/migrations", label: "Database Migrations", icon: RiGitBranchLine, roles: ["super_admin"], platformOnly: true },
      { href: "/platform/infrastructure/backups", label: "Backup & Recovery", icon: RiSave3Line, roles: ["super_admin"], platformOnly: true },
    ],
  },
  {
    label: "Billing & Subscriptions",
    icon: RiBillLine,
    items: [
      { href: "/platform/billing", label: "Subscriptions & Plans", icon: RiBillLine, roles: ["super_admin"], platformOnly: true },
      { href: "/platform/billing/invoices", label: "Invoices & Payments", icon: RiFileTextLine, roles: ["super_admin"], platformOnly: true },
      { href: "/platform/billing/usage", label: "Usage & Consumption", icon: RiBarChartLine, roles: ["super_admin"], platformOnly: true },
      { href: "/platform/billing/plans", label: "Pricing & Add-ons", icon: RiPriceTag3Line, roles: ["super_admin"], platformOnly: true },
    ],
  },
  {
    label: "Product & Modules",
    icon: RiApps2Line,
    items: [
      { href: "/platform/modules", label: "Modules & Studio", icon: RiApps2Line, roles: ["super_admin"], platformOnly: true },
    ],
  },
  {
    label: "Platform Administration",
    icon: RiShieldUserLine,
    items: [
      { href: "/platform/admin", label: "Administrators & Roles", icon: RiShieldUserLine, roles: ["super_admin"], platformOnly: true },
      { href: "/platform/admin/sessions", label: "Admin Sessions", icon: RiLoginBoxLine, roles: ["super_admin"], platformOnly: true },
    ],
  },
  {
    label: "Monitoring & Operations",
    icon: RiHeartPulseLine,
    items: [
      { href: "/platform/monitoring", label: "Service Health", icon: RiHeartPulseLine, roles: ["super_admin"], platformOnly: true },
    ],
  },
  {
    label: "Security & Compliance",
    icon: RiShieldCheckLine,
    items: [
      { href: "/platform/security", label: "Security & Audit", icon: RiKey2Line, roles: ["super_admin"], platformOnly: true },
    ],
  },
  {
    label: "Support Management",
    icon: RiInboxLine,
    items: [
      { href: "/platform/support", label: "Support Tickets", icon: RiInboxLine, roles: ["super_admin"], platformOnly: true },
      { href: "/platform/support/access-grants", label: "Access Grants", icon: RiLockLine, roles: ["super_admin"], platformOnly: true },
      { href: "/platform/support/activity", label: "Support Activity", icon: RiHistoryLine, roles: ["super_admin"], platformOnly: true },
    ],
  },
  {
    label: "Platform Settings",
    icon: RiSettings3Line,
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
  enabledModules?: readonly string[],
) {
  return NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter(
      (item) =>
        (!item.permission || hasPermission(permissions, item.permission)) &&
        (!item.roles || item.roles.some((role) => roles.includes(role))) &&
        (!item.platformOnly || isPlatformWorkspace(tenantSlug)) &&
        (!item.tenantOnly || !isPlatformWorkspace(tenantSlug)) &&
        (!item.tenantSlugs || (tenantSlug !== undefined && item.tenantSlugs.includes(tenantSlug))) &&
        (!item.module || !enabledModules || enabledModules.includes(item.module)),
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
  enabledModules?: readonly string[],
) {
  if (previewPermissions) {
    return NAV_SECTIONS.map((section) => ({
      ...section,
      items: section.items.filter(
        (item) =>
          !item.platformOnly &&
          (!item.tenantSlugs || (tenantSlug !== undefined && item.tenantSlugs.includes(tenantSlug))) &&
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
            (!item.tenantOnly || !isPlatformWorkspace(tenantSlug)) &&
            (!item.tenantSlugs || (tenantSlug !== undefined && item.tenantSlugs.includes(tenantSlug))) &&
            (!item.module || !enabledModules || enabledModules.includes(item.module)),
        ),
      })).filter((section) => section.items.length > 0)
    : visibleSections(permissions, roles, tenantSlug, enabledModules);
}
