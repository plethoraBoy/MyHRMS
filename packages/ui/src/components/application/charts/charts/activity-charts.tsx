"use client";

import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { RiArrowLeftSLine, RiArrowRightSLine } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { cx } from "@workspace/ui/utils/cx";

import { ChartCard } from "../core/chart-card";
import { ChartTooltip, type ChartTooltipProps } from "../core/chart-tooltip";
import type { BaseChartProps, MatrixCell } from "../chart-types";
import {
  CHART_AXIS,
  CHART_GRID,
  CHART_TRACK,
  activePayload,
  average,
  chartColor,
  clamp,
  formatCompactNumber,
  formatShortDate,
  heatColor,
  percent,
  sum,
} from "../chart-utils";

/* ------------------------------------------------------------------ */
/* Activity rings                                                      */
/* ------------------------------------------------------------------ */

export interface ActivityRing {
  key?: string;
  label: string;
  value: number;
  target: number;
  color?: string;
  unit?: string;
  description?: string;
}

export interface ActivityRingsProps {
  rings: ActivityRing[];
  title?: string;
  description?: string;
  centerValue?: string;
  centerLabel?: string;
  loading?: boolean;
  error?: Error | null;
  className?: string;
  ariaLabel?: string;
  onRingClick?: (ring: ActivityRing) => void;
}

/** Concentric progress rings with a center metric and a described legend. */
export function ActivityRings({
  rings,
  title = "Activity",
  description,
  centerValue,
  centerLabel,
  loading,
  error,
  className,
  ariaLabel = "Activity rings",
  onRingClick,
}: ActivityRingsProps) {
  const size = 180;
  const stroke = 13;
  const gap = 6;

  return (
    <ChartCard
      title={title}
      description={description}
      ariaLabel={ariaLabel}
      loading={loading}
      error={error}
      empty={rings.length === 0}
      height={200}
      className={className}
    >
      <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center sm:justify-around">
        <svg
          viewBox={`0 0 ${size} ${size}`}
          className="size-40 shrink-0"
          role="img"
          aria-label={rings.map((ring) => `${ring.label}: ${percent(ring.value, ring.target).toFixed(0)}%`).join(", ")}
        >
          {rings.map((ring, index) => {
            const radius = size / 2 - stroke / 2 - index * (stroke + gap);
            const circumference = 2 * Math.PI * radius;
            const ratio = clamp(ring.target === 0 ? 0 : ring.value / ring.target, 0, 1);
            return (
              <g key={ring.key ?? ring.label} transform={`rotate(-90 ${size / 2} ${size / 2})`}>
                <circle
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  fill="none"
                  stroke={CHART_TRACK}
                  strokeWidth={stroke}
                />
                <circle
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  fill="none"
                  stroke={ring.color ?? chartColor(index)}
                  strokeWidth={stroke}
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={circumference * (1 - ratio)}
                  className="transition-[stroke-dashoffset] duration-700 ease-out motion-reduce:transition-none"
                />
              </g>
            );
          })}
          {(centerValue || centerLabel) && (
            <g>
              {centerValue && (
                <text
                  x="50%"
                  y="47%"
                  textAnchor="middle"
                  className="fill-text-primary text-title-1-medium"
                >
                  {centerValue}
                </text>
              )}
              {centerLabel && (
                <text x="50%" y="58%" textAnchor="middle" className="fill-text-tertiary text-caption-1-regular">
                  {centerLabel}
                </text>
              )}
            </g>
          )}
        </svg>

        <ul className="flex w-full min-w-0 flex-col gap-3 sm:max-w-56">
          {rings.map((ring, index) => {
            const ratio = percent(ring.value, ring.target);
            return (
              <li key={ring.key ?? ring.label}>
                <button
                  type="button"
                  onClick={() => onRingClick?.(ring)}
                  disabled={!onRingClick}
                  className="flex w-full flex-col gap-0.5 rounded-lg text-start outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring disabled:cursor-default"
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-body-2-medium text-text-primary">
                      <span
                        className="size-2 rounded-full"
                        style={{ backgroundColor: ring.color ?? chartColor(index) }}
                        aria-hidden
                      />
                      {ring.label}
                    </span>
                    <span className="text-body-2-medium text-text-secondary tabular-nums">
                      {ring.value.toLocaleString()}
                      {ring.unit ? ` ${ring.unit}` : ""}
                    </span>
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="h-1 flex-1 overflow-hidden rounded-full bg-chart-track">
                      <span
                        className="block h-full rounded-full transition-[width] duration-700 ease-out motion-reduce:transition-none"
                        style={{
                          width: `${clamp(ratio, 0, 100)}%`,
                          backgroundColor: ring.color ?? chartColor(index),
                        }}
                      />
                    </span>
                    <span className="w-9 text-end text-caption-1-regular text-text-tertiary tabular-nums">
                      {ratio.toFixed(0)}%
                    </span>
                  </span>
                  {ring.description && (
                    <span className="text-caption-1-regular text-text-tertiary">{ring.description}</span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ */
/* Contributions heatmap                                               */
/* ------------------------------------------------------------------ */

export interface ContributionDay {
  date: string;
  value: number;
}

export interface ContributionsHeatmapProps {
  data: ContributionDay[];
  title?: string;
  description?: string;
  loading?: boolean;
  error?: Error | null;
  className?: string;
  /** Months shown per window; navigation shifts by that amount. */
  monthsPerWindow?: number;
  /** Shows the month-window arrows; hide when the dataset is one window. */
  navigable?: boolean;
  /** Noun used in the hover readout, e.g. "activities" or "minutes". */
  unitLabel?: string;
  ariaLabel?: string;
  onDayClick?: (day: ContributionDay) => void;
}

const DAY_MS = 86_400_000;
const WEEKDAYS = ["", "Mon", "", "Wed", "", "Fri", ""];

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** GitHub-style daily activity grid with month windows and intensity levels. */
export function ContributionsHeatmap({
  data,
  title = "Activity",
  description,
  loading,
  error,
  className,
  monthsPerWindow = 12,
  navigable = true,
  unitLabel = "activities",
  ariaLabel = "Contributions heatmap",
  onDayClick,
}: ContributionsHeatmapProps) {
  const [windowOffset, setWindowOffset] = useState(0);
  const [hovered, setHovered] = useState<ContributionDay | null>(null);

  const byDate = useMemo(() => new Map(data.map((day) => [day.date.slice(0, 10), day.value])), [data]);
  const latest = useMemo(() => {
    const max = data.reduce((value, day) => (day.date > value ? day.date : value), "");
    return max ? new Date(`${max.slice(0, 10)}T00:00:00`) : new Date();
  }, [data]);

  const { start, end, weeks } = useMemo(() => {
    const endDate = new Date(latest);
    endDate.setDate(endDate.getDate() - windowOffset * 30 * monthsPerWindow);
    const startDate = new Date(endDate);
    startDate.setMonth(startDate.getMonth() - monthsPerWindow);
    startDate.setDate(startDate.getDate() - startDate.getDay());
    const totalDays = Math.round((endDate.getTime() - startDate.getTime()) / DAY_MS) + 1;
    const weekCount = Math.ceil(totalDays / 7);
    return { start: startDate, end: endDate, weeks: weekCount };
  }, [latest, monthsPerWindow, windowOffset]);

  const max = useMemo(() => Math.max(...data.map((day) => day.value), 1), [data]);
  const monthLabels = useMemo(() => {
    const labels: { label: string; column: number }[] = [];
    const cursor = new Date(start);
    let lastMonth = -1;
    for (let week = 0; week < weeks; week += 1) {
      const date = new Date(cursor.getTime() + week * 7 * DAY_MS);
      if (date.getMonth() !== lastMonth && date <= end) {
        lastMonth = date.getMonth();
        labels.push({
          label: date.toLocaleDateString(undefined, { month: "short" }),
          column: week,
        });
      }
    }
    return labels;
  }, [start, end, weeks]);

  const canGoForward = windowOffset > 0;

  return (
    <ChartCard
      title={title}
      description={description}
      ariaLabel={ariaLabel}
      loading={loading}
      error={error}
      empty={data.length === 0}
      className={className}
      actions={
        navigable ? (
          <div className="flex items-center gap-0.5">
            <Button
              size="xs"
              variant="ghost"
              iconOnly
              aria-label="Earlier activity"
              leadingIcon={RiArrowLeftSLine}
              onClick={() => setWindowOffset((value) => value + 1)}
            />
            <Button
              size="xs"
              variant="ghost"
              iconOnly
              aria-label="Later activity"
              leadingIcon={RiArrowRightSLine}
              onClick={() => setWindowOffset((value) => Math.max(0, value - 1))}
              disabled={!canGoForward}
            />
          </div>
        ) : undefined
      }
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-caption-1-regular text-text-tertiary">
            {hovered
              ? `${formatShortDate(hovered.date)} · ${hovered.value} ${unitLabel}`
              : `${data.length} tracked days`}
          </span>
          <span className="flex items-center gap-1 text-caption-1-regular text-text-tertiary">
            Less
            {[0, 0.25, 0.5, 0.75, 1].map((level) => (
              <span
                key={level}
                className="size-2.5 rounded-[3px]"
                style={{ backgroundColor: heatColor(level) }}
                aria-hidden
              />
            ))}
            More
          </span>
        </div>
      }
    >
      <div className="flex flex-col gap-2" onMouseLeave={() => setHovered(null)}>
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          <div className="mt-[18px] flex shrink-0 flex-col gap-[3px]">
            {WEEKDAYS.map((day, index) => (
              <span key={index} className="h-3 text-[10px] leading-3 text-text-tertiary">
                {day}
              </span>
            ))}
          </div>
          <div className="flex min-w-0 flex-col">
            <div className="relative mb-1 h-4">
              {monthLabels.map((month) => (
                <span
                  key={`${month.label}-${month.column}`}
                  className="absolute text-[10px] text-text-tertiary"
                  style={{ left: `${month.column * 15}px` }}
                >
                  {month.label}
                </span>
              ))}
            </div>
            <div className="flex gap-[3px]" role="grid" aria-label={ariaLabel}>
              {Array.from({ length: weeks }, (_, week) => (
                <div key={week} className="flex flex-col gap-[3px]">
                  {Array.from({ length: 7 }, (_, day) => {
                    const date = new Date(start.getTime() + (week * 7 + day) * DAY_MS);
                    const key = isoDate(date);
                    const value = byDate.get(key) ?? 0;
                    const inWindow = date <= end;
                    return (
                      <button
                        key={day}
                        type="button"
                        tabIndex={inWindow && value > 0 ? 0 : -1}
                        aria-label={`${formatShortDate(key)}: ${value} ${unitLabel}`}
                        title={`${formatShortDate(key)} · ${value}`}
                        disabled={!inWindow}
                        onMouseEnter={() => inWindow && setHovered({ date: key, value })}
                        onFocus={() => inWindow && setHovered({ date: key, value })}
                        onClick={() => onDayClick?.({ date: key, value })}
                        className={cx(
                          "size-3 rounded-[3px] outline-none transition-transform",
                          "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                          inWindow ? "hover:scale-125" : "opacity-20",
                        )}
                        style={{
                          backgroundColor: inWindow ? heatColor(max === 0 ? 0 : value / max) : CHART_TRACK,
                        }}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ */
/* Most active days                                                    */
/* ------------------------------------------------------------------ */

export interface ActiveDay {
  label: string;
  value: number;
  secondary?: number;
}

export interface MostActiveDaysProps {
  data: ActiveDay[];
  title?: string;
  description?: string;
  loading?: boolean;
  error?: Error | null;
  className?: string;
  sort?: "weekday" | "value";
  onDayClick?: (day: ActiveDay) => void;
  ariaLabel?: string;
}

/** Weekday comparison as ranked horizontal bars with share indicators. */
export function MostActiveDays({
  data,
  title = "Most active days",
  description,
  loading,
  error,
  className,
  sort = "weekday",
  onDayClick,
  ariaLabel = "Most active days",
}: MostActiveDaysProps) {
  const rows = useMemo(() => {
    const copy = [...data];
    if (sort === "value") copy.sort((a, b) => b.value - a.value);
    return copy;
  }, [data, sort]);
  const max = Math.max(...rows.map((row) => row.value), 1);
  const total = sum(rows.map((row) => row.value));
  const busiest = rows.reduce<ActiveDay | null>(
    (best, row) => (best === null || row.value > best.value ? row : best),
    null,
  );

  return (
    <ChartCard
      title={title}
      description={description}
      ariaLabel={ariaLabel}
      loading={loading}
      error={error}
      empty={rows.length === 0}
      className={className}
      footer={
        busiest ? (
          <p className="text-caption-1-regular text-text-tertiary">
            Busiest day: <span className="text-text-secondary">{busiest.label}</span> ·{" "}
            {formatCompactNumber(total)} total activities
          </p>
        ) : undefined
      }
    >
      <ul className="flex flex-col gap-3">
        {rows.map((row) => {
          const share = percent(row.value, total);
          return (
            <li key={row.label}>
              <button
                type="button"
                onClick={() => onDayClick?.(row)}
                disabled={!onDayClick}
                className="flex w-full flex-col gap-1 rounded-lg text-start outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring disabled:cursor-default"
              >
                <span className="flex items-baseline justify-between gap-3">
                  <span className="text-body-2-medium text-text-primary">{row.label}</span>
                  <span className="text-caption-1-regular text-text-tertiary tabular-nums">
                    {formatCompactNumber(row.value)} · {share.toFixed(0)}%
                  </span>
                </span>
                <span className="h-2 overflow-hidden rounded-full bg-chart-track">
                  <span
                    className="block h-full rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none"
                    style={{
                      width: `${clamp((row.value / max) * 100, 0, 100)}%`,
                      backgroundColor: chartColor(0),
                    }}
                  />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ */
/* Heatmap matrix                                                      */
/* ------------------------------------------------------------------ */

export interface HeatmapChartProps {
  data: MatrixCell[];
  xLabels: string[];
  yLabels: string[];
  title?: string;
  description?: string;
  loading?: boolean;
  error?: Error | null;
  className?: string;
  /** Pixel size of each cell; the grid scrolls when wider than the card. */
  cellSize?: number;
  formatValue?: (value: number) => string;
  ariaLabel?: string;
  onCellClick?: (cell: MatrixCell) => void;
}

/** Day × hour style matrix with a theme-aware continuous color ramp. */
export function HeatmapChart({
  data,
  xLabels,
  yLabels,
  title = "Activity by hour",
  description,
  loading,
  error,
  className,
  cellSize = 18,
  formatValue = (value) => String(value),
  ariaLabel = "Heatmap",
  onCellClick,
}: HeatmapChartProps) {
  const [hovered, setHovered] = useState<MatrixCell | null>(null);
  const max = useMemo(() => Math.max(...data.map((cell) => cell.value), 1), [data]);
  const lookup = useMemo(
    () => new Map(data.map((cell) => [`${cell.y}|${cell.x}`, cell])),
    [data],
  );

  return (
    <ChartCard
      title={title}
      description={description}
      ariaLabel={ariaLabel}
      loading={loading}
      error={error}
      empty={data.length === 0 || xLabels.length === 0 || yLabels.length === 0}
      className={className}
      footer={
        <div className="flex items-center justify-between gap-2">
          <span className="text-caption-1-regular text-text-tertiary">
            {hovered ? `${hovered.y} · ${hovered.x} · ${formatValue(hovered.value)}` : "Hover a cell for details"}
          </span>
          <span className="flex items-center gap-1 text-caption-1-regular text-text-tertiary">
            Low
            <span
              className="h-2 w-12 rounded-full"
              style={{
                background: `linear-gradient(to right, ${heatColor(0)}, ${heatColor(1)})`,
              }}
              aria-hidden
            />
            High
          </span>
        </div>
      }
    >
      <div className="overflow-x-auto pb-1" onMouseLeave={() => setHovered(null)}>
        <div className="inline-flex min-w-full flex-col gap-1">
          <div className="flex gap-1 ps-10">
            {xLabels.map((label) => (
              <span
                key={label}
                className="shrink-0 text-center text-[10px] leading-3 text-text-tertiary"
                style={{ width: cellSize }}
              >
                {label}
              </span>
            ))}
          </div>
          {yLabels.map((y) => (
            <div key={y} className="flex items-center gap-1">
              <span className="w-9 shrink-0 truncate text-end text-[10px] text-text-tertiary">{y}</span>
              {xLabels.map((x) => {
                const cell = lookup.get(`${y}|${x}`);
                const value = cell?.value ?? 0;
                return (
                  <button
                    key={x}
                    type="button"
                    tabIndex={value > 0 ? 0 : -1}
                    aria-label={`${y} ${x}: ${formatValue(value)}`}
                    onMouseEnter={() => setHovered({ x, y, value })}
                    onFocus={() => setHovered({ x, y, value })}
                    onClick={() => cell && onCellClick?.(cell)}
                    className="shrink-0 rounded-[3px] outline-none transition-transform hover:scale-110 focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                    style={{
                      width: cellSize,
                      height: cellSize,
                      backgroundColor: heatColor(value / max),
                    }}
                  />
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ */
/* Steps / daily activity                                              */
/* ------------------------------------------------------------------ */

export interface StepsPoint {
  label: string;
  value: number;
  previous?: number;
}

export interface StepsChartProps extends BaseChartProps<StepsPoint> {
  unit?: string;
  goal?: number;
  locale?: string;
}

/** Daily activity bars with an average reference line and a goal marker. */
export function StepsChart({
  data,
  title = "Daily activity",
  description,
  loading,
  error,
  height = 220,
  unit,
  goal,
  locale,
  onDataPointClick,
  className,
  ariaLabel,
}: StepsChartProps) {
  const values = data.map((point) => point.value);
  const avg = average(values);
  const total = sum(values);
  const best = data.reduce<StepsPoint | null>(
    (top, point) => (top === null || point.value > top.value ? point : top),
    null,
  );

  return (
    <ChartCard
      title={title}
      description={description}
      ariaLabel={ariaLabel ?? title}
      loading={loading}
      error={error}
      empty={data.length === 0}
      height={height}
      className={className}
      footer={
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-caption-1-regular text-text-tertiary">
          <span>Total {formatCompactNumber(total, { locale })}</span>
          <span>Average {formatCompactNumber(avg, { locale })}</span>
          {best && <span>Best {best.label}</span>}
        </div>
      }
    >
      <div role="img" aria-label={ariaLabel ?? `${title} bar chart`}>
        <ResponsiveContainer width="100%" height={height} debounce={120}>
          <BarChart
            data={data}
            accessibilityLayer
            margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
            onClick={(state) => {
              const point = activePayload<StepsPoint>(state);
              if (point) onDataPointClick?.(point);
            }}
          >
            <CartesianGrid vertical={false} stroke={CHART_GRID} strokeDasharray="3 5" />
            <XAxis
              dataKey="label"
              tickLine={false}
              axisLine={false}
              tickMargin={10}
              interval="preserveStartEnd"
              tick={{ fontSize: 11, fill: CHART_AXIS }}
            />
            <YAxis
              width={44}
              tickLine={false}
              axisLine={false}
              tickFormatter={(value: number) => formatCompactNumber(value, { locale })}
              tick={{ fontSize: 11, fill: CHART_AXIS }}
            />
            <Tooltip
              cursor={{ fill: "var(--color-background-secondary-hover)", opacity: 0.5 }}
              content={(props) => (
                <ChartTooltip
                  {...(props as unknown as ChartTooltipProps)}
                  formatter={(value) =>
                    `${formatCompactNumber(value, { locale })}${unit ? ` ${unit}` : ""}`
                  }
                />
              )}
            />
            {avg > 0 && (
              <ReferenceLine
                y={avg}
                stroke={chartColor(3)}
                strokeDasharray="4 4"
                label={{
                  value: `Avg ${formatCompactNumber(avg, { locale })}`,
                  position: "insideTopRight",
                  fill: CHART_AXIS,
                  fontSize: 10,
                }}
              />
            )}
            {goal !== undefined && goal > 0 && (
              <ReferenceLine y={goal} stroke={chartColor(2)} strokeDasharray="2 3" />
            )}
            <Bar dataKey="value" name={unit ? `Activity (${unit})` : "Activity"} fill={chartColor(0)} radius={[5, 5, 0, 0]} maxBarSize={26} animationDuration={450} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}
