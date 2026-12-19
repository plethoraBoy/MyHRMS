"use client";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { cx } from "@workspace/ui/utils/cx";
import { RiBarChartLine, RiLineChartLine } from "@/lib/icons";

import { PICKED_ORDER_POINTS, WORKLOAD_BARS } from "./warehouse-data";
import { RiArrowUpRightLine } from "./warehouse-icons";

function MetricChip() {
  return (
    <span aria-hidden className="mb-1 inline-block size-2.5 shrink-0 rounded-sm bg-warehouse-rack" />
  );
}

function ProgressMeter({ label, value, className }: { label: string; value: number; className?: string }) {
  return (
    <div className={cx("w-28 shrink-0", className)}>
      <div className="flex items-center justify-between text-caption-2-regular text-text-tertiary">
        <span className="truncate">{label}</span>
        <span className="text-text-secondary tabular-nums">{value}%</span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        className="mt-1 h-1 overflow-hidden rounded-full bg-chart-track"
      >
        <div
          className="relative h-full rounded-full bg-warehouse-route"
          style={{ width: `${value}%` }}
        >
          <span className="absolute end-0 top-1/2 size-1.5 -translate-y-1/2 rounded-full bg-warehouse-route" />
        </div>
      </div>
    </div>
  );
}

function CardHeader({ title, icon: Icon }: { title: string; icon: typeof RiBarChartLine }) {
  return (
    <header className="flex items-center justify-between gap-3">
      <h2 className="text-body-2-medium text-text-primary">{title}</h2>
      <div className="flex items-center gap-1">
        <Button variant="secondary" size="xs" iconOnly leadingIcon={Icon} aria-label={`${title} chart options`} />
        <Button variant="secondary" size="xs" iconOnly leadingIcon={RiArrowUpRightLine} aria-label={`Open ${title}`} />
      </div>
    </header>
  );
}

function WorkloadBars() {
  const max = Math.max(...WORKLOAD_BARS);
  return (
    <div
      role="img"
      aria-label="Warehouse uploads per interval"
      className="mt-3 flex h-16 items-end justify-between gap-[3px]"
    >
      {WORKLOAD_BARS.map((value, index) => (
        <span
          key={index}
          className="w-[3px] shrink-0 rounded-full bg-warehouse-rack sm:w-1"
          style={{ height: `${(value / max) * 100}%`, opacity: 0.45 + (value / max) * 0.55 }}
        />
      ))}
    </div>
  );
}

function smoothPath(points: Array<[number, number]>): string {
  if (points.length < 2) return "";
  let d = `M ${points[0][0]} ${points[0][1]}`;
  for (let index = 0; index < points.length - 1; index += 1) {
    const p0 = points[index - 1] ?? points[index];
    const p1 = points[index];
    const p2 = points[index + 1];
    const p3 = points[index + 2] ?? p2;
    const cp1x = p1[0] + (p2[0] - p0[0]) / 6;
    const cp1y = p1[1] + (p2[1] - p0[1]) / 6;
    const cp2x = p2[0] - (p3[0] - p1[0]) / 6;
    const cp2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C ${cp1x} ${cp1y}, ${cp2x} ${cp2y}, ${p2[0]} ${p2[1]}`;
  }
  return d;
}

function PickedOrdersLine() {
  const width = 320;
  const height = 84;
  const max = Math.max(...PICKED_ORDER_POINTS);
  const points = PICKED_ORDER_POINTS.map(
    (value, index) =>
      [
        (index / (PICKED_ORDER_POINTS.length - 1)) * width,
        height - 6 - (value / max) * (height - 16),
      ] as [number, number],
  );
  const peak = points.reduce((best, point, index) => (point[1] < points[best][1] ? index : best), 0);
  const gridlines = [
    { label: "140k", y: height * 0.2 },
    { label: "110k", y: height * 0.45 },
    { label: "80k", y: height * 0.7 },
  ];

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="mt-2 h-16 w-full"
      role="img"
      aria-label="Daily picked orders trend"
    >
      {gridlines.map((line) => (
        <g key={line.label}>
          <line
            x1="0"
            x2={width}
            y1={line.y}
            y2={line.y}
            className="stroke-separator-border"
            strokeDasharray="3 5"
            strokeWidth="1"
          />
          <text x="2" y={line.y - 3} className="fill-text-tertiary text-caption-2-regular">
            {line.label}
          </text>
        </g>
      ))}
      <path
        d={smoothPath(points)}
        fill="none"
        className="stroke-warehouse-route"
        strokeWidth="1.8"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
      <circle
        cx={points[peak][0]}
        cy={points[peak][1]}
        r="3"
        className="fill-warehouse-route stroke-background-primary-default"
        strokeWidth="1.5"
      />
    </svg>
  );
}

export function WorkloadCard({ className }: { className?: string }) {
  return (
    <section
      aria-label="Warehouse workload"
      className={cx(
        "flex flex-col rounded-2xl border border-border-button-default bg-background-primary-default p-3.5 shadow-card",
        className,
      )}
    >
      <CardHeader title="Warehouse workload" icon={RiBarChartLine} />
      <div className="mt-1.5 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <p className="flex items-baseline gap-1.5">
          <MetricChip />
          <span className="text-title-1-semibold tabular-nums text-text-primary">5.867</span>
          <span className="text-caption-1-regular text-text-tertiary">/ uploads</span>
        </p>
        <ProgressMeter label="Warehouse" value={84} />
      </div>
      <WorkloadBars />
    </section>
  );
}

export function PickedOrdersCard({ className }: { className?: string }) {
  return (
    <section
      aria-label="Daily picked orders"
      className={cx(
        "flex flex-col rounded-2xl border border-border-button-default bg-background-primary-default p-3.5 shadow-card",
        className,
      )}
    >
      <CardHeader title="Daily picked orders" icon={RiLineChartLine} />
      <div className="mt-1.5 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <p className="flex items-baseline gap-1.5">
          <MetricChip />
          <span className="text-title-1-semibold tabular-nums text-text-primary">125.321</span>
          <span className="text-caption-1-regular text-text-tertiary">/ orders</span>
        </p>
        <ProgressMeter label="Processed" value={62} />
      </div>
      <PickedOrdersLine />
    </section>
  );
}
