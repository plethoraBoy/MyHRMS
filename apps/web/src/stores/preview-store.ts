"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

import { PERMISSIONS } from "@workspace/shared/permissions";

/**
 * Tenant preview for the platform operator: a support access grant (scope "*",
 * time-limited) lets the admin open tenant module pages without the customer's
 * credentials. The role below only filters which menus show — the API still
 * enforces the admin's real super_admin permissions.
 */
export interface PreviewRole {
  id: string;
  label: string;
  permissions: string[];
}

const VIEW_PERMISSIONS = Object.values(PERMISSIONS).filter((p) => p.endsWith(".view") || p.endsWith(".export"));

export const PREVIEW_ROLES: PreviewRole[] = [
  { id: "tenant_admin", label: "Tenant admin", permissions: [PERMISSIONS.all] },
  {
    id: "hr_manager",
    label: "HR manager",
    permissions: [...VIEW_PERMISSIONS, PERMISSIONS.organizationManage, PERMISSIONS.auditView, PERMISSIONS.employeeCreate, PERMISSIONS.employeeUpdate],
  },
  {
    id: "manager",
    label: "Manager",
    permissions: [PERMISSIONS.employeeView, PERMISSIONS.leaveApply, PERMISSIONS.leaveView, PERMISSIONS.leaveApprove, PERMISSIONS.attendanceView, PERMISSIONS.performanceView, PERMISSIONS.onboardingView, PERMISSIONS.serviceDeskView],
  },
  {
    id: "employee",
    label: "Employee",
    permissions: [PERMISSIONS.leaveApply, PERMISSIONS.leaveView, PERMISSIONS.attendanceView, PERMISSIONS.employeeView, PERMISSIONS.learningView, PERMISSIONS.onboardingView, PERMISSIONS.documentsView, PERMISSIONS.serviceDeskView],
  },
  { id: "auditor", label: "Auditor", permissions: [PERMISSIONS.auditView, PERMISSIONS.reportsExport, PERMISSIONS.employeeView] },
];

interface TenantPreviewState {
  grantId: string | null;
  tenantId: string | null;
  tenantName: string | null;
  expiresAt: string | null;
  roleId: string;
  start: (grant: { id: string; tenantId: string; tenantName: string; expiresAt: string }) => void;
  exit: () => void;
  setRole: (roleId: string) => void;
}

export const useTenantPreview = create<TenantPreviewState>()(
  persist(
    (set) => ({
      grantId: null,
      tenantId: null,
      tenantName: null,
      expiresAt: null,
      roleId: "tenant_admin",
      start: (grant) =>
        set({ grantId: grant.id, tenantId: grant.tenantId, tenantName: grant.tenantName, expiresAt: grant.expiresAt }),
      exit: () => set({ grantId: null, tenantId: null, tenantName: null, expiresAt: null }),
      setRole: (roleId) => set({ roleId }),
    }),
    { name: "dorcos-hrms-preview" },
  ),
);

/** Grant headers for the API client; null once expired so a dead grant never leaks. */
export function activePreviewGrant(): { id: string; tenantId: string } | null {
  const { grantId, tenantId, expiresAt } = useTenantPreview.getState();
  if (!grantId || !tenantId || !expiresAt || new Date(expiresAt).getTime() <= Date.now()) return null;
  return { id: grantId, tenantId };
}

export function previewRolePermissions(roleId: string): string[] {
  return PREVIEW_ROLES.find((role) => role.id === roleId)?.permissions ?? PREVIEW_ROLES[0].permissions;
}
