"use client";

import { useMemo } from "react";
import {
  RiAddLine,
  RiBuilding2Line,
  RiCalendarCheckLine,
  RiGroupLine,
  RiInboxLine,
  RiTeamLine,
} from "@remixicon/react";

import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { StatCards, type Stat } from "@workspace/ui/components/application/dashboard/stat-cards";
import { Table, TableBody, TableCell, TableColumn, TableHeader, TableRow } from "@workspace/ui/components/base/table/table";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { formatDateTime } from "@workspace/shared/format";
import { hasPermission, PERMISSIONS } from "@workspace/shared/permissions";
import {
  useAuditLog,
  useCompanies,
  useDepartments,
  useEmployees,
  useLeaveApplications,
} from "@workspace/api-client/hooks";

import { useAuth } from "@/lib/auth-store";
import { LinkButton } from "@/components/link-button";
import { OrganizationPanel } from "@/modules/organization/components/organization-panel";
import { WorkforceAnalytics } from "@/modules/analytics/components/workforce-analytics";

const LEAVE_TONE: Record<string, StatusTone> = {
  approved: "success",
  rejected: "danger",
  pending: "warning",
  cancelled: "neutral",
};

export function OverviewView() {
  const user = useAuth((state) => state.user);
  const permissions = user?.permissions ?? [];
  const canManageOrg = hasPermission(permissions, PERMISSIONS.organizationManage);
  const canViewEmployees = hasPermission(permissions, PERMISSIONS.employeeView);
  const canCreateEmployee = hasPermission(permissions, PERMISSIONS.employeeCreate);
  const canViewLeave = hasPermission(permissions, PERMISSIONS.leaveView);
  const canApplyLeave = hasPermission(permissions, PERMISSIONS.leaveApply);
  const canViewAudit = hasPermission(permissions, PERMISSIONS.auditView);

  const companies = useCompanies();
  const departments = useDepartments();
  const employees = useEmployees({ page: 1, per_page: 200 });
  const leave = useLeaveApplications({ page: 1, per_page: 10 });
  const audit = useAuditLog(1, 8, canViewAudit);

  const companyList = companies.data?.data ?? [];
  const departmentList = departments.data?.data ?? [];
  const employeeList = employees.data?.data ?? [];
  const leaveList = leave.data?.data ?? [];

  const stats: Stat[] = useMemo(() => {
    const active = employeeList.filter((e) => e.status === "active").length;
    const pending = leaveList.filter((l) => l.status === "pending").length;
    const activePct = employeeList.length ? Math.round((active / employeeList.length) * 100) : 0;
    const items: Stat[] = [];
    if (canViewEmployees) {
      items.push({ icon: RiTeamLine, label: "Workforce", value: String(employeeList.length), delta: "employees", deltaColor: "neutral" });
      items.push({ icon: RiGroupLine, label: "Active employees", value: String(active), delta: `${activePct}%`, deltaColor: "lime" });
    }
    if (canViewLeave) {
      items.push({ icon: RiCalendarCheckLine, label: "Leave requests", value: String(leaveList.length), delta: `${pending} pending`, deltaColor: pending > 0 ? "rose" : "neutral" });
    }
    if (canManageOrg) {
      items.push({ icon: RiBuilding2Line, label: "Departments", value: String(departmentList.length), delta: `${companyList.length} companies`, deltaColor: "neutral" });
    }
    return items;
  }, [employeeList, leaveList, companyList, departmentList, canViewEmployees, canViewLeave, canManageOrg]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
        title={`Welcome back, ${user?.fullName?.split(" ")[0] ?? "there"}`}
        description="Your HR workspace."
        actions={
          <>
            {canApplyLeave && (
              <LinkButton href="/leave" variant="secondary" size="small" leadingIcon={RiCalendarCheckLine}>
                Apply for leave
              </LinkButton>
            )}
            {canCreateEmployee && (
              <LinkButton href="/employees" variant="primary" size="small" leadingIcon={RiAddLine}>
                Add employee
              </LinkButton>
            )}
          </>
        }
      />

      {stats.length > 0 && (employees.isLoading || leave.isLoading ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24 rounded-2xl" />)}
        </div>
      ) : (
        <StatCards variant="plain" stats={stats} columns={4} />
      ))}

      <div className={canManageOrg || audit.data ? "grid grid-cols-1 gap-6 xl:grid-cols-[1.4fr_1fr]" : "grid grid-cols-1 gap-6"}>
        {canViewLeave && (
          <SectionCard title="Recent leave activity" description="Latest leave requests in your scope." action={<LinkButton href="/leave" variant="ghost" size="small">View all</LinkButton>}>
            {leave.isLoading ? (
              <div className="p-5"><Skeleton shape="text" className="w-full" /></div>
            ) : leaveList.length === 0 ? (
              <EmptyState icon={RiCalendarCheckLine} title="No leave requests yet" body="Leave requests in your scope will appear here." />
            ) : (
              <Table size="sm" aria-label="Recent leave applications">
                <TableHeader>
                  <TableColumn isRowHeader>Dates</TableColumn>
                  <TableColumn>Days</TableColumn>
                  <TableColumn>Reason</TableColumn>
                  <TableColumn>Status</TableColumn>
                </TableHeader>
                <TableBody>
                  {leaveList.map((item) => (
                    <TableRow key={item.id} id={item.id}>
                      <TableCell>{item.start_date} - {item.end_date}</TableCell>
                      <TableCell>{Number(item.days)}</TableCell>
                      <TableCell>{item.reason}</TableCell>
                      <TableCell><StatusBadge tone={LEAVE_TONE[item.status] ?? "neutral"}>{item.status}</StatusBadge></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </SectionCard>
        )}

        {(canManageOrg || audit.data) && (
          <div className="flex flex-col gap-6">
            {canManageOrg && <OrganizationPanel />}
            {audit.data && (
              <SectionCard title="Recent activity" description="Latest audited actions.">
                <ul className="divide-y divide-separator-border">
                  {audit.data.data.map(([entityId, action, entityType, createdAt]) => (
                    <li key={`${entityId}-${createdAt}-${action}`} className="flex items-center gap-3 px-5 py-2.5">
                      <RiInboxLine className="size-4 shrink-0 text-foreground-icon-tertiary" aria-hidden />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-body-2-medium text-text-primary">{action}</p>
                        <p className="text-caption-1-regular text-text-tertiary">{entityType} - {formatDateTime(createdAt)}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              </SectionCard>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
