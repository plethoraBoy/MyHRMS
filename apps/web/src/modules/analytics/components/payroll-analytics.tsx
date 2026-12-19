"use client";

import { useMemo, useState } from "react";

import { RiLockLine } from "@/lib/icons";
import { EarningsChart } from "@workspace/ui/components/application/charts/charts/revenue-charts";
import {
  BarList,
  ScatterChart,
} from "@workspace/ui/components/application/charts/charts/traffic-charts";
import type { ChartPeriod } from "@workspace/ui/components/application/charts/chart-types";
import { formatCompactNumber, formatCurrency } from "@workspace/ui/components/application/charts/chart-utils";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { hasAnyPermission, hasPermission, PERMISSIONS } from "@workspace/shared/permissions";
import {
  useDepartments,
  useEmployees,
  usePayrollRuns,
  usePayslips,
} from "@workspace/api-client/hooks";

import { useAuth } from "@/stores/auth-store";
import { aggregatePayroll } from "../lib/aggregate";
import { AnalyticsSectionHeader } from "./section-header";

export function PayrollAnalytics() {
  const user = useAuth((state) => state.user);
  const canView = Boolean(user && hasPermission(user.permissions, PERMISSIONS.payrollView));
  if (!canView) return null;
  return <PayrollAnalyticsBody />;
}

function PayrollAnalyticsBody() {
  const user = useAuth((state) => state.user);
  const [period, setPeriod] = useState<ChartPeriod>("month");
  const runs = usePayrollRuns();
  const payslips = usePayslips({ page: 1, per_page: 50 });
  const employees = useEmployees({ page: 1, per_page: 200 });
  const departments = useDepartments();

  const analytics = useMemo(
    () =>
      aggregatePayroll(
        runs.data?.data ?? [],
        payslips.data?.data ?? [],
        employees.data?.data ?? [],
        departments.data?.data ?? [],
      ),
    [runs.data, payslips.data, employees.data, departments.data],
  );

  const canSeeOrg = Boolean(
    user &&
      hasAnyPermission(user.permissions, [
        PERMISSIONS.payrollManage,
        PERMISSIONS.payrollProcess,
        PERMISSIONS.payrollApprove,
      ]),
  );

  const earnings = useMemo(() => {
    if (period === "month") {
      return analytics.monthly.map((row) => ({ label: row.label, net: row.net, gross: row.gross }));
    }
    const groups = new Map<string, { label: string; net: number; gross: number }>();
    for (const row of analytics.monthly) {
      const [year, month] = row.key.split("-").map(Number);
      const key = period === "quarter" ? `${year}-Q${Math.ceil(month / 3)}` : String(year);
      const label =
        period === "quarter" ? `Q${Math.ceil(month / 3)} ${String(year).slice(2)}` : String(year);
      const group = groups.get(key) ?? { label, net: 0, gross: 0 };
      group.net += row.net;
      group.gross += row.gross;
      groups.set(key, group);
    }
    return [...groups.values()];
  }, [analytics.monthly, period]);

  const scatter = useMemo(
    () =>
      (payslips.data?.data ?? []).map((payslip) => ({
        x: Number(payslip.gross),
        y: Number(payslip.net),
        z: Number(payslip.deductions),
        label: payslip.period_month + "/" + payslip.period_year,
      })),
    [payslips.data],
  );

  const currency = analytics.currency;
  const error = (runs.error ?? payslips.error ?? employees.error) as Error | null;

  return (
    <section aria-label="Payroll analytics" className="flex flex-col gap-4">
      <AnalyticsSectionHeader
        title="Payroll analytics"
        description={`${analytics.payslipCount} payslips · latest net ${formatCurrency(analytics.latestNet, { currency, compact: true })}`}
      />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.5fr_1fr]">
        <EarningsChart
          title="Earnings by period"
          description="Gross and net payroll across processed periods."
          data={earnings}
          currency={currency}
          netLabel="Net pay"
          grossLabel="Gross pay"
          period={period}
          onPeriodChange={setPeriod}
          loading={payslips.isLoading}
          error={error}
        />
        <BarList
          title="Payroll run status"
          description="Lifecycle state of every payroll run."
          data={analytics.runStatuses}
          formatValue={(value) => `${value} runs`}
          loading={runs.isLoading}
          error={runs.error as Error | null}
        />
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <ScatterChart
          title="Gross vs net pay"
          description="Each payslip plotted by gross and net, sized by deductions."
          data={scatter}
          xLabel="Gross"
          yLabel="Net"
          bubble
          trendLine
          loading={payslips.isLoading}
          error={payslips.error as Error | null}
        />
        {canSeeOrg ? (
          <BarList
            title="Net pay by department"
            description="Latest payslips grouped by department."
            data={analytics.departmentNet}
            formatValue={(value) => formatCurrency(value, { currency, compact: true })}
            loading={payslips.isLoading || employees.isLoading || departments.isLoading}
            error={error}
          />
        ) : (
          <div className="flex min-h-40 items-center justify-center rounded-3xl border border-dashed border-border-button-default bg-background-primary-default p-6">
            <EmptyState
              icon={RiLockLine}
              title="Department breakdown unavailable"
              body="Net pay by department is visible to payroll administrators only."
            />
          </div>
        )}
      </div>
      <p className="text-caption-1-regular text-text-tertiary">
        Figures come from processed payslips visible to your role
        {analytics.payslipCount > 0 && ` (${formatCompactNumber(analytics.payslipCount)} loaded)`}.
      </p>
    </section>
  );
}
