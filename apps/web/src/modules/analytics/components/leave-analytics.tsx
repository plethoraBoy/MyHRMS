"use client";

import { useMemo, useState } from "react";
import { RiCloseLine } from "@remixicon/react";

import { BarList, RadialChart } from "@workspace/ui/components/application/charts/charts/traffic-charts";
import { LineChart } from "@workspace/ui/components/application/charts/charts/revenue-charts";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { formatDate } from "@workspace/shared/format";
import { hasPermission, PERMISSIONS } from "@workspace/shared/permissions";
import {
  useDepartments,
  useEmployees,
  useLeaveApplications,
  useLeaveBalances,
  useLeaveTypes,
} from "@workspace/api-client/hooks";

import { useAuth } from "@/stores/auth-store";
import { aggregateLeave } from "../lib/aggregate";
import { AnalyticsSectionHeader } from "./section-header";

const LEAVE_TONE: Record<string, StatusTone> = {
  approved: "success",
  rejected: "danger",
  pending: "warning",
  cancelled: "neutral",
};

export function LeaveAnalytics() {
  const user = useAuth((state) => state.user);
  const canView = Boolean(user && hasPermission(user.permissions, PERMISSIONS.leaveView));
  if (!canView) return null;
  return <LeaveAnalyticsBody />;
}

function LeaveAnalyticsBody() {
  const year = new Date().getFullYear();
  const applications = useLeaveApplications({ page: 1, per_page: 100 });
  const types = useLeaveTypes();
  const balances = useLeaveBalances({ year });
  const employees = useEmployees({ page: 1, per_page: 200 });
  const departments = useDepartments();
  const [selectedType, setSelectedType] = useState<string | null>(null);

  const applicationList = applications.data?.data ?? [];
  const typeList = types.data?.data ?? [];
  const employeeList = employees.data?.data ?? [];
  const analytics = useMemo(
    () =>
      aggregateLeave(
        applicationList,
        typeList,
        balances.data?.data ?? [],
        employeeList,
        departments.data?.data ?? [],
      ),
    [applicationList, typeList, balances.data?.data, employeeList, departments.data?.data],
  );

  const monthly = useMemo(
    () => analytics.monthly.map((month) => ({ ...month })),
    [analytics.monthly],
  );

  const typeName = useMemo(() => new Map(typeList.map((type) => [type.id, type.name])), [typeList]);
  const employeeName = useMemo(
    () =>
      new Map(
        employeeList.map((employee) => [
          employee.id,
          `${employee.first_name} ${employee.last_name}`.trim(),
        ]),
      ),
    [employeeList],
  );

  const drilled = useMemo(
    () =>
      selectedType
        ? applicationList
            .filter((application) => (typeName.get(application.leave_type_id) ?? "Leave") === selectedType)
            .sort((a, b) => b.created_at.localeCompare(a.created_at))
            .slice(0, 20)
        : [],
    [applicationList, selectedType, typeName],
  );

  const error = (applications.error ?? types.error ?? balances.error) as Error | null;
  const coreLoading = applications.isLoading || types.isLoading;
  const loading = coreLoading || balances.isLoading;

  return (
    <section aria-label="Leave analytics" className="flex flex-col gap-4">
      <AnalyticsSectionHeader
        title="Leave analytics"
        description={`${analytics.total} requests · ${analytics.approved} approved · ${analytics.pending} awaiting a decision`}
      />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_1.5fr]">
        <RadialChart
          title="Balance utilization"
          description="Approved days against the days still available."
          metrics={[
            {
              key: "utilization",
              label: "Utilization",
              value: Math.round(analytics.utilization.percent),
              target: 100,
              unit: "%",
            },
            {
              key: "remaining",
              label: "Days remaining",
              value: Math.round(analytics.utilization.remaining),
              target: Math.max(
                Math.round(analytics.utilization.remaining + analytics.utilization.used),
                1,
              ),
            },
          ]}
          formatValue={(value) => String(Math.round(value))}
          loading={loading}
          error={error}
        />
        <LineChart
          title="Leave days per month"
          description="Approved, pending and rejected days across twelve months."
          data={monthly}
          height={220}
          series={[
            { key: "approved", label: "Approved" },
            { key: "pending", label: "Pending" },
            { key: "rejected", label: "Rejected" },
          ]}
          loading={coreLoading}
          error={error}
        />
      </div>
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <div className="flex flex-col gap-3">
          <BarList
            title="Days by leave type"
            description="Requested days per leave type. Select one for recent requests."
            data={analytics.byType}
            formatValue={(value) => `${value.toFixed(1)} days`}
            loading={coreLoading}
            error={error}
            onItemClick={(item) =>
              setSelectedType((current) => (current === item.label ? null : item.label))
            }
          />
          {selectedType && (
            <div className="rounded-3xl border border-border-button-default bg-background-secondary-default p-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-body-medium text-text-primary">
                  {selectedType}
                  <span className="ms-2 text-text-tertiary">({drilled.length})</span>
                </p>
                <Button
                  size="xs"
                  variant="ghost"
                  iconOnly
                  aria-label="Close leave details"
                  leadingIcon={RiCloseLine}
                  onClick={() => setSelectedType(null)}
                />
              </div>
              {drilled.length === 0 ? (
                <p className="py-4 text-center text-body-2-regular text-text-tertiary">
                  No requests of this type.
                </p>
              ) : (
                <ul className="flex max-h-64 flex-col divide-y divide-separator-border overflow-y-auto">
                  {drilled.map((application) => (
                    <li key={application.id} className="flex items-center justify-between gap-3 py-2">
                      <div className="min-w-0">
                        <p className="truncate text-body-2-medium text-text-primary">
                          {employeeName.get(application.employee_id) ?? "Employee"}
                        </p>
                        <p className="truncate text-caption-1-regular text-text-tertiary">
                          {formatDate(application.start_date)} → {formatDate(application.end_date)} ·{" "}
                          {Number(application.days)} days
                        </p>
                      </div>
                      <StatusBadge tone={LEAVE_TONE[application.status] ?? "neutral"}>
                        {application.status}
                      </StatusBadge>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
        <BarList
          title="Approved days by department"
          description="Where approved leave is concentrated."
          data={analytics.departmentDays}
          formatValue={(value) => `${value.toFixed(1)} days`}
          loading={coreLoading || employees.isLoading || departments.isLoading}
          error={error}
        />
      </div>
    </section>
  );
}
