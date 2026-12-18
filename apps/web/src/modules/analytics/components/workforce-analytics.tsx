"use client";

import { useMemo, useState } from "react";
import { RiCloseLine } from "@/lib/icons";

import { ActivityRings } from "@workspace/ui/components/application/charts/charts/activity-charts";
import { BarList } from "@workspace/ui/components/application/charts/charts/traffic-charts";
import { LineChart } from "@workspace/ui/components/application/charts/charts/revenue-charts";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { hasPermission, PERMISSIONS } from "@workspace/shared/permissions";
import { useDepartments, useEmployees, useWorkforceAnalytics } from "@workspace/api-client/hooks";

import { useAuth } from "@/stores/auth-store";
import { aggregateWorkforce, mapWorkforceAnalytics } from "../lib/aggregate";
import { AnalyticsSectionHeader } from "./section-header";

const STATUS_TONE: Record<string, StatusTone> = {
  active: "success",
  probation: "warning",
  suspended: "danger",
  terminated: "neutral",
};

/** "full_time" -> "Full time" for distribution labels. */
function humanize(value: string): string {
  const text = value.replaceAll("_", " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function WorkforceAnalytics() {
  const user = useAuth((state) => state.user);
  // Mirrors the backend analytics policy: elevated HR/admin roles (whole
  // tenant) or a manager (their reports). Plain employees never see this.
  const roles = user?.roles ?? [];
  const canView = Boolean(
    user &&
      (roles.includes("manager") ||
        ["super_admin", "tenant_admin", "hr_manager", "hr_executive"].some((r) => roles.includes(r))),
  );
  if (!canView) return null;
  return <WorkforceAnalyticsBody />;
}

function WorkforceAnalyticsBody() {
  const employees = useEmployees({ page: 1, per_page: 200 });
  const departments = useDepartments();
  const workforce = useWorkforceAnalytics();
  const [selectedDepartment, setSelectedDepartment] = useState<string | null>(null);
  const list = employees.data?.data ?? [];
  const departmentList = departments.data?.data ?? [];
  const analytics = useMemo(() => {
    const server = workforce.data?.data;
    return server
      ? mapWorkforceAnalytics(server, departmentList)
      : aggregateWorkforce(list, departmentList);
  }, [workforce.data, list, departmentList]);

  const growth = useMemo(
    () =>
      analytics.growth.map((month) => ({
        label: month.label,
        headcount: month.headcount,
        joiners: month.joiners,
      })),
    [analytics.growth],
  );

  const departmentNames = useMemo(
    () => new Map(departmentList.map((department) => [department.id, department.name])),
    [departmentList],
  );

  const drilled = useMemo(() => {
    if (!selectedDepartment) return [];
    return list.filter((employee) => {
      const label = employee.department_id
        ? (departmentNames.get(employee.department_id) ?? "Unknown department")
        : "Unassigned";
      return label === selectedDepartment;
    });
  }, [list, selectedDepartment, departmentNames]);

  const employmentTypes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const employee of list) {
      const label = humanize(employee.employment_type || "unspecified");
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value);
  }, [list]);

  const tenure = useMemo(() => {
    const buckets = [
      { label: "Under 1 year", max: 1, value: 0 },
      { label: "1-3 years", max: 3, value: 0 },
      { label: "3-5 years", max: 5, value: 0 },
      { label: "5+ years", max: Number.POSITIVE_INFINITY, value: 0 },
    ];
    const now = Date.now();
    for (const employee of list) {
      const joined = new Date(employee.joining_date).getTime();
      if (Number.isNaN(joined)) continue;
      const years = (now - joined) / (365.25 * 86_400_000);
      const bucket = buckets.find((b) => years < b.max) ?? buckets[buckets.length - 1];
      bucket.value += 1;
    }
    return buckets.filter((b) => b.value > 0).map(({ label, value }) => ({ label, value }));
  }, [list]);

  return (
    <section aria-label="Workforce analytics" className="flex flex-col gap-4">
      <AnalyticsSectionHeader
        title="Workforce analytics"
        description="Headcount movement, composition and department distribution."
      />
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-3">
        <LineChart
          className="xl:col-span-2"
          title="Headcount and joiners"
          description="Rolling twelve months, cumulative headcount against monthly joiners."
          data={growth}
          height={240}
          series={[
            { key: "headcount", label: "Headcount" },
            { key: "joiners", label: "Joiners" },
          ]}
          loading={employees.isLoading}
          error={employees.error as Error | null}
        />
        <ActivityRings
          title="Workforce composition"
          description="Share of the workforce in each employment state."
          centerValue={String(analytics.total)}
          centerLabel="employees"
          rings={[
            {
              key: "active",
              label: "Active",
              value: analytics.active,
              target: Math.max(analytics.total, 1),
              description: `${analytics.activeRate.toFixed(0)}% of the workforce`,
            },
            {
              key: "probation",
              label: "Probation",
              value: analytics.probation,
              target: Math.max(analytics.total, 1),
              description: "In their trial period",
            },
            {
              key: "terminated",
              label: "Inactive",
              value: analytics.terminated + analytics.suspended,
              target: Math.max(analytics.total, 1),
              description: "Terminated or suspended",
            },
            {
              key: "joiners",
              label: "New joiners",
              value: analytics.newJoiners,
              target: Math.max(analytics.total, 1),
              description: "Joined in the last 30 days",
            },
          ]}
          loading={employees.isLoading}
          error={employees.error as Error | null}
        />
      </div>
      <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-2 xl:grid-cols-4">
        <div className="flex flex-col gap-3">
          <BarList
            title="Department distribution"
            description="Employees per department. Select one to inspect the team."
            data={analytics.departments}
            formatValue={(value) => `${value} employees`}
            loading={employees.isLoading || departments.isLoading}
            error={(employees.error ?? departments.error) as Error | null}
            sort="value"
            onItemClick={(item) =>
              setSelectedDepartment((current) => (current === item.label ? null : item.label))
            }
          />
          {selectedDepartment && (
            <div className="rounded-3xl border border-border-button-default bg-background-secondary-default p-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-body-medium text-text-primary">
                  {selectedDepartment}
                  <span className="ms-2 text-text-tertiary">({drilled.length})</span>
                </p>
                <Button
                  size="xs"
                  variant="ghost"
                  iconOnly
                  aria-label="Close department details"
                  leadingIcon={RiCloseLine}
                  onClick={() => setSelectedDepartment(null)}
                />
              </div>
              {drilled.length === 0 ? (
                <p className="py-4 text-center text-body-2-regular text-text-tertiary">
                  No employees in this department.
                </p>
              ) : (
                <ul className="flex max-h-64 flex-col divide-y divide-separator-border overflow-y-auto">
                  {drilled.map((employee) => (
                    <li key={employee.id} className="flex items-center justify-between gap-3 py-2">
                      <div className="min-w-0">
                        <p className="truncate text-body-2-medium text-text-primary">
                          {employee.first_name} {employee.last_name}
                        </p>
                        <p className="truncate text-caption-1-regular text-text-tertiary">
                          {employee.designation} · {employee.employee_number}
                        </p>
                      </div>
                      <StatusBadge tone={STATUS_TONE[employee.status] ?? "neutral"}>
                        {employee.status}
                      </StatusBadge>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
        <BarList
          title="Employment status"
          description="Current status mix across the workforce."
          data={analytics.statuses}
          formatValue={(value) => `${value} employees`}
          loading={employees.isLoading}
          error={employees.error as Error | null}
          sort="value"
        />
        <BarList
          title="Employment type"
          description="Full-time, contract and other engagement types."
          data={employmentTypes}
          formatValue={(value) => `${value} employees`}
          loading={employees.isLoading}
          error={employees.error as Error | null}
          sort="value"
        />
        <BarList
          title="Tenure"
          description="How long the workforce has been with the company."
          data={tenure}
          formatValue={(value) => `${value} employees`}
          loading={employees.isLoading}
          error={employees.error as Error | null}
        />
      </div>
    </section>
  );
}
