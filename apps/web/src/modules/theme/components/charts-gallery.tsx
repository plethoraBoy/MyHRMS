"use client";

import { Chip } from "@workspace/ui/components/base/badges/chip";
import {
  ActivityRings,
  ContributionsHeatmap,
  HeatmapChart,
  MostActiveDays,
  StepsChart,
} from "@workspace/ui/components/application/charts/charts/activity-charts";
import { PerformanceScore } from "@workspace/ui/components/application/charts/charts/performance-chart";
import {
  AreaChart,
  ComboChart,
  EarningsChart,
  LineChart,
  RevenueChart,
} from "@workspace/ui/components/application/charts/charts/revenue-charts";
import {
  BarList,
  FunnelChart,
  RadarChart,
  RadialChart,
  SankeyChart,
  ScatterChart,
  StageBars,
} from "@workspace/ui/components/application/charts/charts/traffic-charts";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const revenue = MONTHS.map((label, index) => ({
  label,
  current: 420_000 + index * 38_000 + (index % 3) * 12_000,
  previous: 360_000 + index * 26_000,
}));

const applications = MONTHS.map((label, index) => ({
  label,
  applications: 48 + ((index * 13) % 40),
  hires: 6 + ((index * 5) % 12),
}));

const combo = MONTHS.map((label, index) => ({
  label,
  bar: 32 + ((index * 9) % 28),
  line: 62 + ((index * 7) % 22),
}));

const earnings = MONTHS.slice(0, 6).map((label, index) => ({
  label,
  net: 780_000 + index * 42_000,
  gross: 960_000 + index * 48_000,
}));

const headcount = MONTHS.map((label, index) => ({
  label,
  headcount: 118 + index * 6,
  joiners: 4 + ((index * 3) % 9),
}));

const weekdayActivity = [
  { label: "Mon", value: 186 },
  { label: "Tue", value: 204 },
  { label: "Wed", value: 232 },
  { label: "Thu", value: 198 },
  { label: "Fri", value: 171 },
  { label: "Sat", value: 54 },
  { label: "Sun", value: 32 },
];

const contributions = Array.from({ length: 182 }, (_, index) => {
  const date = new Date(2026, 11, 9);
  date.setDate(date.getDate() - (181 - index));
  return {
    date: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`,
    value: (index * 7) % 11,
  };
});

const hours = ["08", "09", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19"];
const dayLabels = ["Mon", "Tue", "Wed", "Thu", "Fri"];
const punchMatrix = dayLabels.flatMap((day, row) =>
  hours.map((hour, column) => ({
    x: hour,
    y: day,
    value: Math.max(0, Math.round(8 * Math.exp(-((column - 2) ** 2) / 8) + ((row * 3 + column * 2) % 5))),
  })),
);

const steps = Array.from({ length: 14 }, (_, index) => ({
  label: String(index + 1),
  value: 6200 + ((index * 977) % 4800),
}));

const departments = [
  { label: "Engineering", value: 64 },
  { label: "Sales", value: 42 },
  { label: "Operations", value: 31 },
  { label: "Finance", value: 18 },
  { label: "People", value: 14 },
];

const funnel = [
  { label: "Applied", value: 480 },
  { label: "Screened", value: 312 },
  { label: "Interviewed", value: 148 },
  { label: "Offers", value: 54 },
  { label: "Hired", value: 38 },
];

const pipeline = [
  { label: "Applied", value: 480 },
  { label: "Screened", value: 312 },
  { label: "Interviewed", value: 148 },
  { label: "Offer", value: 54 },
  { label: "Hired", value: 38 },
];

const radar = [
  { dimension: "Goals", current: 84, previous: 68 },
  { dimension: "Reviews", current: 76, previous: 61 },
  { dimension: "Engagement", current: 88, previous: 73 },
  { dimension: "Learning", current: 64, previous: 52 },
  { dimension: "Retention", current: 91, previous: 80 },
];

const gauges = [
  { key: "attendance", label: "Attendance", value: 92, target: 100, unit: "%" },
  { key: "goals", label: "Goals", value: 74, target: 100, unit: "%" },
  { key: "reviews", label: "Reviews", value: 58, target: 100, unit: "%" },
];

const scatter = Array.from({ length: 24 }, (_, index) => ({
  x: 40 + index * 3 + (index % 4) * 6,
  y: 28 + index * 2 + (index % 5) * 7,
  z: 10 + ((index * 13) % 40),
  label: `Batch ${index + 1}`,
}));

const sankeyNodes = [
  { id: "applied", label: "Applied" },
  { id: "screened", label: "Screened" },
  { id: "interview", label: "Interview" },
  { id: "offer", label: "Offer" },
  { id: "hired", label: "Hired" },
  { id: "rejected", label: "Rejected" },
];

const sankeyLinks = [
  { source: "applied", target: "screened", value: 120 },
  { source: "screened", target: "interview", value: 70 },
  { source: "screened", target: "rejected", value: 50 },
  { source: "interview", target: "offer", value: 30 },
  { source: "interview", target: "rejected", value: 40 },
  { source: "offer", target: "hired", value: 18 },
  { source: "offer", target: "rejected", value: 12 },
];

const rings = [
  { key: "goals", label: "Goals", value: 84, target: 100, description: "Objectives on track" },
  { key: "reviews", label: "Reviews", value: 61, target: 100, description: "Reviews completed" },
  { key: "learning", label: "Learning", value: 42, target: 100, description: "Mandatory courses done" },
];

const performanceMetrics = [
  { key: "goals", label: "Goal completion", value: 84, target: 100, unit: "%", delta: 6, description: "Across 32 weighted goals" },
  { key: "reviews", label: "Review completion", value: 61, target: 100, unit: "%", delta: -4, description: "19 of 31 reviews completed" },
  { key: "rating", label: "Average rating", value: 4.2, target: 5, unit: "/5", delta: 0.3, description: "Manager ratings" },
  { key: "engagement", label: "Engagement", value: 88, target: 100, unit: "%", delta: 2, description: "Survey participation" },
];

/**
 * Every chart component on one page, using sample data. The theme controls
 * above it change the tokens live, so this doubles as the visual regression
 * surface for the analytics system: light/dark and accent changes apply with
 * no per-chart overrides.
 */
export function ChartsGallery() {
  return (
    <section aria-label="Chart gallery" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-title-2-medium text-text-primary">Charts</h2>
          <p className="mt-0.5 text-body-2-regular text-text-secondary">
            All 18 reusable chart components, live against the current theme tokens.
          </p>
        </div>
        <Chip variant="caption" color="neutral">
          Sample data
        </Chip>
      </div>

      <div className="grid grid-cols-1 items-start gap-6 2xl:grid-cols-2">
        <RevenueChart data={revenue} title="Revenue" description="Current vs previous period." height={220} />
        <EarningsChart data={earnings} title="Earnings" description="Net and gross pay per period." height={220} />
        <AreaChart
          data={applications}
          series={[
            { key: "applications", label: "Applications" },
            { key: "hires", label: "Hires" },
          ]}
          variant="overlap"
          title="Area chart"
          description="Overlapping series with toggleable legend."
          height={220}
        />
        <ComboChart data={combo} title="Combo chart" description="Bars and line on independent axes." height={220} />
        <LineChart
          data={headcount}
          series={[
            { key: "headcount", label: "Headcount" },
            { key: "joiners", label: "Joiners" },
          ]}
          title="Line chart"
          description="Smooth curves with multiple series."
          height={220}
        />
        <StepsChart data={steps} title="Steps chart" description="Daily activity with average line." height={200} />
        <ActivityRings rings={rings} title="Activity rings" description="Concentric progress toward targets." />
        <MostActiveDays data={weekdayActivity} title="Most active days" description="Weekday comparison." />
        <RadialChart metrics={gauges} title="Radial chart" description="Circular gauges with center values." />
        <RadarChart
          data={radar}
          dimensionKey="dimension"
          series={[
            { key: "current", label: "Current" },
            { key: "previous", label: "Previous" },
          ]}
          title="Radar chart"
          description="Two datasets across five dimensions."
        />
        <BarList data={departments} title="Bar list" description="Ranked categories with share bars." formatValue={(value) => `${value} people`} />
        <FunnelChart data={funnel} title="Funnel chart" description="Stage conversion and drop-off." />
        <StageBars data={pipeline} title="Stage bars" description="Pipeline volume by stage." />
        <ScatterChart
          data={scatter}
          title="Scatter chart"
          description="Bubble sizes and a trend line."
          xLabel="Score"
          yLabel="Tenure"
          bubble
          trendLine
        />
        <PerformanceScore
          score={82}
          metrics={performanceMetrics}
          title="Performance score"
          description="Composite score with a metric breakdown."
        />
        <div className="2xl:col-span-2">
          <ContributionsHeatmap
            data={contributions}
            title="Contributions heatmap"
            description="Six months of daily activity."
            monthsPerWindow={6}
            navigable={false}
            unitLabel="events"
          />
        </div>
        <div className="2xl:col-span-2">
          <HeatmapChart
            data={punchMatrix}
            xLabels={hours}
            yLabels={dayLabels}
            title="Heatmap chart"
            description="Check-ins by weekday and hour."
            formatValue={(value) => `${value} check-ins`}
          />
        </div>
        <div className="2xl:col-span-2">
          <SankeyChart
            nodes={sankeyNodes}
            links={sankeyLinks}
            title="Sankey chart"
            description="Proportional hiring flows between stages."
            formatValue={(value) => `${value} candidates`}
          />
        </div>
      </div>
    </section>
  );
}
