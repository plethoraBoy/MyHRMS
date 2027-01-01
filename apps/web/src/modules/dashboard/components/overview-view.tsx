"use client";

import { useMemo, useState } from "react";
import {
  RiAddLine,
  RiBuilding2Line,
  RiCalendarCheckLine,
  RiGroupLine,
  RiHistoryLine,
  RiInboxLine,
  RiMailLine,
  RiMoneyRupeeCircleLine,
  RiTeamLine,
  RiTimeLine,
  RiUserHeartLine,
} from "@/lib/icons";

import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { StatCards, type Stat } from "@workspace/ui/components/application/dashboard/stat-cards";
import { Table, TableBody, TableCell, TableColumn, TableHeader, TableRow } from "@workspace/ui/components/base/table/table";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SearchField } from "@workspace/ui/components/base/search-field/search-field";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { formatDate, formatDateTime } from "@workspace/shared/format";
import { hasPermission, PERMISSIONS } from "@workspace/shared/permissions";
import {
  useAttendanceSummary,
  useAuditLog,
  useCompanies,
  useDepartments,
  useEmployees,
  useHolidays,
  useLeaveApplications,
  useLeaveBalances,
  usePayslips,
  usePlatformOrganizations,
  usePlatformProvisioningJobs,
} from "@workspace/api-client/hooks";

import { useAuth } from "@/stores/auth-store";
import { activePreviewGrant } from "@/stores/preview-store";
import { PLATFORM_TENANT_SLUG, isPlatformWorkspace } from "@/lib/navigation";
import { LinkButton } from "@/components/link-button";
import { OrganizationPanel } from "@/modules/organization/components/organization-panel";
import { SetupProgressCard } from "@/modules/setup/components/setup-progress-card";
import { WorkforceAnalytics } from "@/modules/analytics/components/workforce-analytics";
import { ScheduleCard } from "@/modules/dashboard/components/schedule-card";

const LEAVE_TONE: Record<string, StatusTone> = {
  approved: "success",
  rejected: "danger",
  pending: "warning",
  cancelled: "neutral",
};

function TenantOverview() {
  const user = useAuth((state) => state.user);
  const permissions = user?.permissions ?? [];
  const canManageOrg = hasPermission(permissions, PERMISSIONS.organizationManage);
  // Workforce aggregates are HR/manager data (mirrors the backend analytics
  // policy): elevated HR/admin roles, or a manager (scoped to their reports).
  // A plain employee holds employee.view for the directory but sees only
  // their personal dashboard here.
  const roles = user?.roles ?? [];
  const isElevatedRole = ["super_admin", "tenant_admin", "hr_manager", "hr_executive"].some((r) => roles.includes(r));
  const canViewWorkforce = isElevatedRole || roles.includes("manager");
  const canCreateEmployee = hasPermission(permissions, PERMISSIONS.employeeCreate);
  const canViewLeave = hasPermission(permissions, PERMISSIONS.leaveView);
  const canApplyLeave = hasPermission(permissions, PERMISSIONS.leaveApply);
  const canViewAttendance = hasPermission(permissions, PERMISSIONS.attendanceView);
  const canViewPayroll = hasPermission(permissions, PERMISSIONS.payrollView);
  const canViewPerformance = hasPermission(permissions, PERMISSIONS.performanceView);
  const canViewAudit = hasPermission(permissions, PERMISSIONS.auditView);

  const companies = useCompanies();
  const departments = useDepartments();
  const employees = useEmployees({ page: 1, per_page: 200 });
  const leave = useLeaveApplications({ page: 1, per_page: 100 });
  const holidays = useHolidays({}, canViewLeave);
  const holidayList = holidays.data?.data ?? [];
  const audit = useAuditLog(1, 8, canViewAudit);
  // Personal dashboard data (self-scoped on the server), fetched only for
  // users who do not manage others: leave balance, this month's attendance,
  // and the latest payslip.
  const personalEnabled = !canViewWorkforce;
  const leaveBalances = useLeaveBalances({}, personalEnabled && canApplyLeave);
  const attendanceSummary = useAttendanceSummary({}, personalEnabled && canViewAttendance);
  const payslips = usePayslips({ page: 1, per_page: 1 }, personalEnabled && canViewPayroll);

  const companyList = companies.data?.data ?? [];
  const departmentList = departments.data?.data ?? [];
  const employeeList = employees.data?.data ?? [];
  const leaveList = leave.data?.data ?? [];

  const stats: Stat[] = useMemo(() => {
    const active = employeeList.filter((e) => e.status === "active").length;
    const pending = leaveList.filter((l) => l.status === "pending").length;
    const activePct = employeeList.length ? Math.round((active / employeeList.length) * 100) : 0;
    const items: Stat[] = [];
    if (canViewWorkforce) {
      items.push({ icon: RiTeamLine, label: "Workforce", value: String(employeeList.length), delta: "employees", deltaColor: "neutral", tone: "blue" });
      items.push({ icon: RiGroupLine, label: "Active employees", value: String(active), delta: `${activePct}%`, deltaColor: "lime", tone: "emerald" });
      if (canViewLeave) {
        items.push({ icon: RiCalendarCheckLine, label: "Leave requests", value: String(leaveList.length), delta: `${pending} pending`, deltaColor: pending > 0 ? "rose" : "neutral", tone: "orange" });
      }
    } else {
      // Personal dashboard: my balance, my attendance, my payslip.
      if (canApplyLeave) {
        const balanceDays = (leaveBalances.data?.data ?? []).reduce((sum, b) => sum + (Number.parseFloat(b.balance_days) || 0), 0);
        items.push({
          icon: RiCalendarCheckLine,
          label: "Leave balance",
          value: leaveBalances.isError ? "—" : String(Math.round(balanceDays * 10) / 10),
          delta: leaveBalances.isError ? "not linked" : `${pending} pending`,
          deltaColor: pending > 0 ? "rose" : "neutral",
        });
      }
      if (canViewAttendance) {
        const totals = attendanceSummary.data?.data?.totals;
        items.push({
          icon: RiTimeLine,
          label: "Present this month",
          value: String(totals?.present_days ?? 0),
          delta: `${totals?.absent_days ?? 0} absent`,
          deltaColor: (totals?.absent_days ?? 0) > 0 ? "rose" : "neutral",
        });
      }
      const latestSlip = payslips.data?.data?.[0];
      if (canViewPayroll && latestSlip) {
        const period = new Date(latestSlip.period_year, latestSlip.period_month - 1).toLocaleDateString(undefined, { month: "short", year: "numeric" });
        items.push({
          icon: RiMoneyRupeeCircleLine,
          label: "Latest payslip",
          value: `${latestSlip.currency} ${latestSlip.net}`,
          delta: `${period} · net pay`,
          deltaColor: "lime",
        });
      }
    }
    if (canManageOrg) {
      items.push({ icon: RiBuilding2Line, label: "Departments", value: String(departmentList.length), delta: `${companyList.length} companies`, deltaColor: "neutral", tone: "purple" });
    }
    return items;
    // Depend on the query results, not the `?? []` fallbacks: those are fresh
    // arrays on every render while loading and would defeat the memo.
  }, [employees.data, leave.data, companies.data, departments.data, canViewWorkforce, canViewLeave, canApplyLeave, canViewAttendance, canViewPayroll, canManageOrg, leaveBalances.data, leaveBalances.isError, attendanceSummary.data, payslips.data]);

  const ownEmployee = employeeList.find((e) => e.user_id === user?.userId) ?? null;
  const employeeNameById = useMemo(
    () => new Map(employeeList.map((e) => [e.id, `${e.first_name} ${e.last_name}`])),
    // The query result, not the `?? []` fallback (a fresh array each render).
    [employees.data],
  );
  const [leaveSearch, setLeaveSearch] = useState("");
  const filteredLeave = useMemo(() => {
    const query = leaveSearch.trim().toLowerCase();
    if (!query) return leaveList;
    return leaveList.filter((item) =>
      [
        employeeNameById.get(item.employee_id),
        item.reason,
        item.status,
        item.start_date,
        item.end_date,
      ].some((value) => (value ?? "").toLowerCase().includes(query)),
    );
  }, [leaveList, leaveSearch, employeeNameById]);
  const ownDepartment = departmentList.find((d) => d.id === ownEmployee?.department_id);
  const ownCompany = companyList.find((c) => c.id === ownEmployee?.company_id);
  const profileRows: [string, string][] = [
    ["Email", user?.email ?? "—"],
    ["Role", (user?.roles ?? []).join(", ") || "—"],
    ["Employee no.", ownEmployee?.employee_number ?? "—"],
    ["Designation", ownEmployee?.designation || "—"],
    ["Department", ownDepartment?.name ?? "—"],
    ["Company", ownCompany?.name ?? "—"],
    ["Employment type", ownEmployee?.employment_type ?? "—"],
    ["Joined", ownEmployee?.joining_date ? formatDate(ownEmployee.joining_date) : "—"],
    ["Status", ownEmployee?.status ?? "—"],
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={`Welcome back, ${user?.fullName?.split(" ")[0] ?? "there"}`}
        description={
          canViewWorkforce
            ? "Your HR workspace: workforce, leave and activity at a glance."
            : "Your workspace: balances, attendance and profile in one place."
        }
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

      {canManageOrg && <SetupProgressCard />}
      {canManageOrg && (
        <div id="organization">
          <OrganizationPanel />
        </div>
      )}

      {stats.length > 0 && ((employees.isLoading || leave.isLoading || (!canViewWorkforce && (leaveBalances.isLoading || attendanceSummary.isLoading || payslips.isLoading))) ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="flex min-w-0 flex-col rounded-3xl border border-border-button-default bg-background-primary-default p-2"
            >
              <div className="flex w-full items-start justify-between gap-2.5 p-2">
                <Skeleton className="size-10 rounded-full" />
              </div>
              <div className="flex flex-col gap-2 px-2 pt-2.5 pb-3.5">
                <Skeleton shape="text" className="w-24" />
                <Skeleton className="h-8 w-20 rounded-lg" />
              </div>
              <div className="mt-auto flex w-full items-center gap-2 rounded-2xl bg-background-secondary-default px-2.5 py-2">
                <Skeleton shape="text" className="w-20" />
                <Skeleton className="ms-auto h-6 w-14 rounded-full" />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <StatCards variant="footer" stats={stats} columns={4} />
      ))}

      <WorkforceAnalytics />

      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-3">
        <SectionCard
          className="xl:col-span-1"
          title="My profile"
          description="Key employee details at a glance."
        >
          <div className="flex flex-col">
            <div className="flex items-center gap-3 border-b border-separator-border px-5 py-4">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-background-secondary-default ring-1 ring-border-button-default">
                <RiUserHeartLine className="size-5 text-foreground-icon-secondary" aria-hidden />
              </span>
              <div className="min-w-0">
                <p className="truncate text-body-2-medium text-text-primary">{user?.fullName ?? "—"}</p>
                <p className="truncate text-caption-1-regular text-text-tertiary">{ownEmployee?.designation || user?.roles?.[0] || "Workspace member"}</p>
              </div>
            </div>
            <dl className="divide-y divide-separator-border">
              {[
                ["Company", ownCompany?.name ?? "—"],
                ["Department", ownDepartment?.name ?? "—"],
                ["Email", user?.email ?? "—"],
                ["Joined", ownEmployee?.joining_date ? formatDate(ownEmployee.joining_date) : "—"],
              ].map(([label, value]) => (
                <div key={label} className="flex items-center justify-between gap-3 px-5 py-3">
                  <dt className="shrink-0 text-caption-1-medium text-text-tertiary">{label}</dt>
                  <dd className="truncate text-body-2-regular text-text-primary">{value}</dd>
                </div>
              ))}
            </dl>
            <div className="flex flex-wrap gap-2 border-t border-separator-border px-5 py-3">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-background-secondary-default px-2.5 py-1 text-caption-1-medium text-text-secondary ring-1 ring-border-button-default">
                <RiBuilding2Line className="size-3.5 text-foreground-icon-tertiary" aria-hidden />
                {companyList.length} {companyList.length === 1 ? "company" : "companies"}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-background-secondary-default px-2.5 py-1 text-caption-1-medium text-text-secondary ring-1 ring-border-button-default">
                <RiMailLine className="size-3.5 text-foreground-icon-tertiary" aria-hidden />
                {ownEmployee?.status ?? "Active"}
              </span>
            </div>
          </div>
        </SectionCard>

        <SectionCard
          className="xl:col-span-2"
          title="Recent activity"
          description="Latest recorded actions in your workspace."
        >
          {canViewAudit && audit.isLoading ? (
            <div className="flex flex-col gap-4 p-5">
              <Skeleton shape="text" className="w-2/3" />
              <Skeleton shape="text" className="w-1/2" />
              <Skeleton shape="text" className="w-3/4" />
            </div>
          ) : (audit.data?.data?.length ?? 0) > 0 ? (
            <ol className="relative m-5 ms-7 border-s border-separator-border">
              {(audit.data?.data ?? []).slice(0, 6).map(([entityId, action, entityType, createdAt], index) => (
                <li key={`${entityId}-${createdAt}-${action}`} className="relative pb-5 ps-5 last:pb-0">
                  <span
                    aria-hidden
                    className="absolute -start-[5px] top-1.5 flex size-2.5 items-center justify-center rounded-full bg-accent-500 ring-4 ring-background-primary-default"
                  />
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-body-2-medium text-text-primary">{action}</p>
                      <p className="mt-0.5 text-caption-1-regular text-text-tertiary">
                        {entityType} · {formatDateTime(createdAt)}
                      </p>
                    </div>
                    {index === 0 && (
                      <span className="inline-flex shrink-0 items-center rounded-full bg-background-secondary-default px-2 py-0.5 text-caption-1-medium text-text-secondary ring-1 ring-border-button-default">
                        Latest
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <EmptyState
              icon={RiHistoryLine}
              title="No activity yet"
              body="Recorded actions, updates and key events will appear here."
            />
          )}
        </SectionCard>
      </div>

      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-3">
        {canViewLeave && (
          <SectionCard
            className="xl:col-span-2"
            title="Recent leave activity"
            description="Latest leave requests in your scope."
            action={
              <div className="flex items-center gap-2">
                <SearchField
                  aria-label="Search leave requests"
                  placeholder="Search leave"
                  value={leaveSearch}
                  onChange={setLeaveSearch}
                  size="small"
                />
                <LinkButton href="/leave" variant="ghost" size="small">
                  View all
                </LinkButton>
              </div>
            }
          >
            {leave.isLoading ? (
              <div className="p-5"><Skeleton shape="text" className="w-full" /></div>
            ) : leaveList.length === 0 ? (
              <EmptyState icon={RiCalendarCheckLine} title="No leave requests yet" body="Requests appear here once employees apply for leave." />
            ) : filteredLeave.length === 0 ? (
              <EmptyState icon={RiCalendarCheckLine} title="No matching requests" body="Try a different name, date or status." />
            ) : (
              <Table size="sm" aria-label="Recent leave applications">
                <TableHeader>
                  <TableColumn isRowHeader>Employee</TableColumn>
                  <TableColumn>Dates</TableColumn>
                  <TableColumn>Days</TableColumn>
                  <TableColumn>Reason</TableColumn>
                  <TableColumn>Status</TableColumn>
                </TableHeader>
                <TableBody>
                  {filteredLeave.slice(0, 10).map((item) => (
                    <TableRow key={item.id} id={item.id}>
                      <TableCell>{employeeNameById.get(item.employee_id) ?? "—"}</TableCell>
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

        {(canViewLeave || canManageOrg || audit.data || !canViewWorkforce) && (
          <div
            className={
              canViewLeave
                ? "flex flex-col gap-6"
                : "grid grid-cols-1 items-start gap-6 xl:col-span-3 xl:grid-cols-3"
            }
          >
            {canViewLeave && (
              <ScheduleCard
                applications={leaveList}
                holidays={holidayList}
                employeeNameById={employeeNameById}
              />
            )}
            {!canViewWorkforce && (
              <SectionCard title="My profile" description="Your employee record in this workspace.">
                <div className="flex flex-col">
                  {!ownEmployee && (
                    <p className="px-5 pt-4 text-body-2-regular text-text-secondary">
                      No employee record is linked to your account yet. Ask HR to create it. Leave
                      balance, attendance and payslips appear here once it is linked.
                    </p>
                  )}
                  <ul className="divide-y divide-separator-border">
                    {profileRows.map(([label, value]) => (
                      <li key={label} className="flex items-center justify-between gap-3 px-5 py-2.5">
                        <span className="shrink-0 text-caption-1-medium text-text-tertiary">{label}</span>
                        <span className="truncate text-body-2-regular text-text-primary">{value}</span>
                      </li>
                    ))}
                  </ul>
                  {(canViewAttendance || canViewPayroll || canViewPerformance) && (
                    <div className="flex flex-wrap gap-2 border-t border-separator-border px-5 py-3">
                      {canViewAttendance && <LinkButton href="/attendance" variant="ghost" size="small">My attendance</LinkButton>}
                      {canViewPayroll && <LinkButton href="/payroll" variant="ghost" size="small">My payslips</LinkButton>}
                      {canViewPerformance && <LinkButton href="/performance" variant="ghost" size="small">My performance</LinkButton>}
                    </div>
                  )}
                </div>
              </SectionCard>
            )}
            {canManageOrg && (
              <div id="organization">
                <OrganizationPanel />
              </div>
            )}
            {audit.data && (
              <SectionCard title="Recent activity" description="Latest audited actions.">
                <ol className="relative m-5 ms-7 border-s border-separator-border">
                  {audit.data.data.map(([entityId, action, entityType, createdAt]) => (
                    <li key={`${entityId}-${createdAt}-${action}`} className="relative pb-4 ps-5 last:pb-0">
                      <span
                        aria-hidden
                        className="absolute -start-[5px] top-1.5 size-2.5 rounded-full bg-accent-500 ring-4 ring-background-primary-default"
                      />
                      <p className="truncate text-body-2-medium text-text-primary">{action}</p>
                      <p className="text-caption-1-regular text-text-tertiary">{entityType} · {formatDateTime(createdAt)}</p>
                    </li>
                  ))}
                </ol>
              </SectionCard>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * SaaS operator dashboard: organizations, tenant databases and provisioning.
 * HR operational widgets belong to customer workspaces, not to the platform.
 */
function PlatformOverview() {
  const organizations = usePlatformOrganizations();
  const jobs = usePlatformProvisioningJobs();
  // The platform tenant is the operator, not a customer: never list or count it.
  const rows = (organizations.data?.data ?? []).filter((row) => row.slug !== PLATFORM_TENANT_SLUG);
  const jobRows = jobs.data?.data ?? [];

  const active = rows.filter((row) => row.status === "active").length;
  const suspended = rows.filter((row) => row.status === "suspended").length;
  const provisioning = rows.filter(
    (row) => row.db_status === "provisioning" || row.db_status === "pending",
  ).length;
  const failed = rows.filter((row) => row.db_status === "failed").length;
  const databases = rows.filter((row) => row.db_name).length;
  const healthy = rows.filter((row) => row.db_status === "active").length;
  const failedJobs = jobRows.filter((job) => job.status === "failed").length;

  const stats: Stat[] = [
    { icon: RiBuilding2Line, label: "Organizations", value: String(rows.length), delta: `${active} active`, deltaColor: "neutral" },
    { icon: RiGroupLine, label: "Suspended", value: String(suspended), delta: "tenants", deltaColor: suspended > 0 ? "rose" : "neutral" },
    { icon: RiCalendarCheckLine, label: "Provisioning", value: String(provisioning), delta: failed > 0 ? `${failed} failed` : "in progress", deltaColor: failed > 0 ? "rose" : "neutral" },
    { icon: RiInboxLine, label: "Tenant databases", value: String(databases), delta: `${healthy} healthy`, deltaColor: healthy === databases && databases > 0 ? "lime" : "neutral" },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Platform overview"
        description="Tenant organizations, their databases and provisioning health."
        actions={
          <LinkButton href="/platform/organizations" variant="primary" size="small" leadingIcon={RiAddLine}>
            Manage organizations
          </LinkButton>
        }
      />

      {organizations.isLoading ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24 rounded-2xl" />)}
        </div>
      ) : organizations.isError ? (
        <ErrorState
          message="Platform metrics could not be loaded."
          retry={
            <Button variant="secondary" size="small" onClick={() => void organizations.refetch()}>
              Try again
            </Button>
          }
        />
      ) : (
        <StatCards variant="plain" stats={stats} columns={4} />
      )}

      <section className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <SectionCard title="Organizations" description="Every customer tenant and its database.">
          {rows.length === 0 ? (
            <EmptyState icon={RiBuilding2Line} title="No organizations yet" body="Create one from the platform console." />
          ) : (
            <Table size="sm" aria-label="Organizations">
              <TableHeader>
                <TableColumn isRowHeader>Organization</TableColumn>
                <TableColumn>Database</TableColumn>
                <TableColumn>Status</TableColumn>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id} id={row.id}>
                    <TableCell>{row.name}</TableCell>
                    <TableCell>{row.db_name ?? "not provisioned"}</TableCell>
                    <TableCell>
                      <StatusBadge tone={row.db_status === "active" ? "success" : row.db_status === "failed" ? "danger" : "warning"}>
                        {row.db_status ?? "pending"}
                      </StatusBadge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </SectionCard>

        <SectionCard title="Provisioning activity" description="Latest database provisioning runs.">
          {jobRows.length === 0 ? (
            <EmptyState
              icon={RiInboxLine}
              title="No provisioning runs yet"
              body="Database provisioning for new organizations appears here."
            />
          ) : (
            <ul className="divide-y divide-separator-border">
              {jobRows.slice(0, 8).map((job) => (
                <li key={job.id} className="flex items-center gap-3 px-5 py-2.5">
                  <StatusBadge tone={job.status === "succeeded" ? "success" : job.status === "failed" ? "danger" : "warning"}>
                    {job.status}
                  </StatusBadge>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-body-2-medium text-text-primary">{job.organisation}</p>
                    <p className="text-caption-1-regular text-text-tertiary">
                      {job.step} - attempt {job.attempts}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {failedJobs > 0 && (
            <p className="border-t border-separator-border px-5 py-3 text-caption-1-regular text-text-error-primary">
              {failedJobs} failed provisioning job{failedJobs === 1 ? "" : "s"} need attention.
            </p>
          )}
        </SectionCard>
      </section>
    </div>
  );
}

export function OverviewView() {
  const user = useAuth((state) => state.user);
  // While previewing a customer tenant the operator works in that tenant's
  // workspace: show the tenant overview, never platform internals.
  if (activePreviewGrant()) return <TenantOverview />;
  return isPlatformWorkspace(user?.tenantSlug) ? <PlatformOverview /> : <TenantOverview />;
}
