"use client";

import { useMemo } from "react";

import { PerformanceScore } from "@workspace/ui/components/application/charts/charts/performance-chart";
import { BarList, RadarChart } from "@workspace/ui/components/application/charts/charts/traffic-charts";
import { hasPermission, PERMISSIONS } from "@workspace/shared/permissions";
import {
  useGoals,
  usePerformanceCycles,
  useReviews,
} from "@workspace/api-client/hooks";

import { useAuth } from "@/stores/auth-store";
import { aggregatePerformance } from "../lib/aggregate";
import { AnalyticsMetrics, AnalyticsSectionHeader } from "./section-header";

export function PerformanceAnalytics() {
  const user = useAuth((state) => state.user);
  const canView = Boolean(user && hasPermission(user.permissions, PERMISSIONS.performanceView));
  if (!canView) return null;
  return <PerformanceAnalyticsBody />;
}

function PerformanceAnalyticsBody() {
  const cycles = usePerformanceCycles();
  const goals = useGoals({ page: 1, per_page: 100 });
  const reviews = useReviews({ page: 1, per_page: 100 });

  const analytics = useMemo(
    () =>
      aggregatePerformance(
        reviews.data?.data ?? [],
        goals.data?.data ?? [],
        cycles.data?.data ?? [],
      ),
    [reviews.data, goals.data, cycles.data],
  );

  const error = (cycles.error ?? goals.error ?? reviews.error) as Error | null;
  const loading = cycles.isLoading || goals.isLoading || reviews.isLoading;

  return (
    <section aria-label="Performance analytics" className="flex flex-col gap-4">
      <AnalyticsSectionHeader
        title="Performance analytics"
        description={`${analytics.reviews} reviews · ${analytics.goals} goals · ${analytics.cyclesActive} active cycles`}
      />
      <AnalyticsMetrics
        items={[
          { label: "Composite score", value: String(Math.round(analytics.score)) },
          { label: "Reviews", value: String(analytics.reviews) },
          { label: "Goals", value: String(analytics.goals) },
          { label: "Active cycles", value: String(analytics.cyclesActive) },
        ]}
      />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <PerformanceScore
          score={analytics.score}
          metrics={analytics.metrics}
          label="Composite score"
          title="Performance score"
          description="Goals, reviews and ratings combined for the current cycle."
          loading={loading}
          error={error}
        />
        <RadarChart
          title="Performance profile"
          description="Each dimension normalized to 100."
          data={analytics.radar}
          dimensionKey="dimension"
          series={[{ key: "score", label: "Current profile" }]}
          maxValue={100}
          loading={loading}
          error={error}
        />
      </div>
      <BarList
        title="Rating distribution"
        description="Completed reviews by star rating."
        data={analytics.ratingBuckets}
        formatValue={(value) => `${value} reviews`}
        loading={loading}
        error={error}
        sort="none"
      />
    </section>
  );
}
