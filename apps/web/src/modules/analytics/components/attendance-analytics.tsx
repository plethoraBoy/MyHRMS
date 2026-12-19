"use client";

import { useMemo } from "react";

import {
  ActivityRings,
  ContributionsHeatmap,
  HeatmapChart,
  MostActiveDays,
} from "@workspace/ui/components/application/charts/charts/activity-charts";
import { LineChart } from "@workspace/ui/components/application/charts/charts/revenue-charts";
import { formatDuration } from "@workspace/ui/components/application/charts/chart-utils";
import { hasPermission, PERMISSIONS } from "@workspace/shared/permissions";
import { useAttendancePolicy, useAttendanceSummary } from "@workspace/api-client/hooks";

import { useAuth } from "@/stores/auth-store";
import { aggregateAttendance } from "../lib/aggregate";
import { AnalyticsMetrics, AnalyticsSectionHeader } from "./section-header";

export function AttendanceAnalytics() {
  const user = useAuth((state) => state.user);
  const canView = Boolean(user && hasPermission(user.permissions, PERMISSIONS.attendanceView));
  if (!canView) return null;
  return <AttendanceAnalyticsBody />;
}

function AttendanceAnalyticsBody() {
  const month = new Date().toISOString().slice(0, 7);
  const summary = useAttendanceSummary({ month });
  const policy = useAttendancePolicy();

  const records = summary.data?.data.records ?? [];
  const totals = summary.data?.data.totals;
  const analytics = useMemo(
    () => aggregateAttendance(records, policy.data?.data),
    [records, policy.data],
  );

  const attendanceRate = useMemo(() => {
    if (!totals || records.length === 0) return 0;
    return ((totals.present_days + totals.half_days * 0.5) / records.length) * 100;
  }, [totals, records.length]);

  const dailySeries = useMemo(
    () =>
      analytics.daily.map((day) => ({
        label: day.label,
        hours: Math.round(day.hours * 10) / 10,
        present: day.present,
      })),
    [analytics.daily],
  );

  const contributions = useMemo(
    () =>
      records.map((record) => ({
        date: record.work_date,
        value: Math.round((record.worked_minutes ?? 0) / 60),
      })),
    [records],
  );

  return (
    <section aria-label="Attendance analytics" className="flex flex-col gap-4">
      <AnalyticsSectionHeader
        title="Attendance analytics"
        description="Presence, hours and punch patterns for the current month."
      />
      <AnalyticsMetrics
        items={[
          { label: "Attendance rate", value: `${attendanceRate.toFixed(0)}%` },
          { label: "Hours logged", value: `${Math.round(analytics.totalMinutes / 60)} h` },
          { label: "Average per record", value: formatDuration(analytics.averageMinutes) },
          { label: "Records this month", value: String(records.length) },
        ]}
      />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.5fr_1fr]">
        <LineChart
          title="Daily hours and presence"
          description="Worked hours against employees present, by day."
          data={dailySeries}
          height={220}
          series={[
            { key: "hours", label: "Hours" },
            { key: "present", label: "Present" },
          ]}
          loading={summary.isLoading}
          error={summary.error as Error | null}
        />
        <ActivityRings
          title="Attendance mix"
          description="Current month across all scoped records."
          centerValue={`${attendanceRate.toFixed(0)}%`}
          centerLabel="attendance"
          rings={[
            {
              key: "present",
              label: "Present days",
              value: totals?.present_days ?? 0,
              target: Math.max(records.length, 1),
              description: "Full days recorded",
            },
            {
              key: "half",
              label: "Half days",
              value: totals?.half_days ?? 0,
              target: Math.max(records.length, 1),
              description: "Short or partial days",
            },
            {
              key: "absent",
              label: "Absent days",
              value: totals?.absent_days ?? 0,
              target: Math.max(records.length, 1),
              description: "No attendance recorded",
            },
            {
              key: "hours",
              label: "Hours logged",
              value: Math.round(analytics.totalMinutes / 60),
              target: Math.max(Math.round((records.length * 8 * 60) / 60), 1),
              description: `Avg ${formatDuration(analytics.averageMinutes)} per record`,
            },
          ]}
          loading={summary.isLoading}
          error={summary.error as Error | null}
        />
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <ContributionsHeatmap
          title="Daily activity"
          description="Hours logged per day this month."
          data={contributions}
          unitLabel="hours"
          monthsPerWindow={1}
          navigable={false}
          loading={summary.isLoading}
          error={summary.error as Error | null}
        />
        <MostActiveDays
          title="Most active days"
          description="Attendance records by weekday."
          data={analytics.weekdays}
          loading={summary.isLoading}
          error={summary.error as Error | null}
        />
      </div>
      <HeatmapChart
        title="Check-in times"
        description="When employees punch in, by weekday and hour."
        data={analytics.punchMatrix}
        xLabels={analytics.hourLabels}
        yLabels={analytics.weekdayLabels}
        formatValue={(value) => `${value} check-ins`}
        loading={summary.isLoading}
        error={summary.error as Error | null}
      />
    </section>
  );
}
