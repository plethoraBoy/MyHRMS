"use client";

import { useMemo, useRef, useState } from "react";
import {
  CartesianGrid,
  ComposedChart,
  Line,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart as RechartsRadarChart,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from "recharts";

import { ChartCard } from "../core/chart-card";
import { ChartExportMenu } from "../core/chart-controls";
import { ChartTooltip, type ChartTooltipProps } from "../core/chart-tooltip";
import { useChartDimensions, useChartExport } from "../chart-hooks";
import type { CategoryPoint, FlowLink, StagePoint } from "../chart-types";
import {
  CHART_AXIS,
  CHART_GRID,
  CHART_TRACK,
  chartColor,
  clamp,
  formatCompactNumber,
  formatPercent,
  layoutFlow,
  linearRegression,
  percent,
  sum,
  tint,
} from "../chart-utils";

/* ------------------------------------------------------------------ */
/* Bar list                                                            */
/* ------------------------------------------------------------------ */

export interface BarListProps {
  data: CategoryPoint[];
  title?: string;
  description?: string;
  loading?: boolean;
  error?: Error | null;
  className?: string;
  /** Shows each row's share of the total next to the value. */
  showPercent?: boolean;
  formatValue?: (value: number) => string;
  sort?: "value" | "label" | "none";
  onItemClick?: (item: CategoryPoint) => void;
  maxItems?: number;
  ariaLabel?: string;
}

/** Ranked categories with proportional bars and share indicators. */
export function BarList({
  data,
  title = "Breakdown",
  description,
  loading,
  error,
  className,
  showPercent = true,
  formatValue = (value) => formatCompactNumber(value),
  sort = "value",
  onItemClick,
  maxItems,
  ariaLabel = "Ranked breakdown",
}: BarListProps) {
  const rows = useMemo(() => {
    const copy = [...data];
    if (sort === "value") copy.sort((a, b) => b.value - a.value);
    if (sort === "label") copy.sort((a, b) => a.label.localeCompare(b.label));
    return maxItems ? copy.slice(0, maxItems) : copy;
  }, [data, sort, maxItems]);
  const max = Math.max(...rows.map((row) => row.value), 1);
  const total = sum(rows.map((row) => row.value));
  const { exportCsv } = useChartExport({
    filename: "bar-list",
    csvHeader: ["Category", "Value"],
    csvRows: rows.map((row) => [row.label, row.value]),
  });

  return (
    <ChartCard
      title={title}
      description={description}
      ariaLabel={ariaLabel}
      loading={loading}
      error={error}
      empty={rows.length === 0}
      className={className}
      actions={<ChartExportMenu onExportCsv={exportCsv} pngDisabled />}
      footer={
        total > 0 ? (
          <p className="text-caption-1-regular text-text-tertiary">
            Total {formatValue(total)} across {rows.length} categories
          </p>
        ) : undefined
      }
    >
      <ol className="flex flex-col gap-3">
        {rows.map((row, index) => (
          <li key={row.id ?? `${row.label}-${index}`}>
            <button
              type="button"
              onClick={() => onItemClick?.(row)}
              disabled={!onItemClick}
              className="flex w-full flex-col gap-1 rounded-lg text-start outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring disabled:cursor-default"
            >
              <span className="flex items-baseline justify-between gap-3">
                <span className="truncate text-body-2-medium text-text-primary">{row.label}</span>
                <span className="shrink-0 text-caption-1-regular text-text-tertiary tabular-nums">
                  {formatValue(row.value)}
                  {showPercent && ` · ${formatPercent(percent(row.value, total), 0)}`}
                </span>
              </span>
              <span className="h-2 overflow-hidden rounded-full bg-chart-track">
                <span
                  className="block h-full rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none"
                  style={{
                    width: `${clamp((row.value / max) * 100, 1.5, 100)}%`,
                    backgroundColor: row.color ?? chartColor(index),
                  }}
                />
              </span>
            </button>
          </li>
        ))}
      </ol>
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ */
/* Funnel                                                              */
/* ------------------------------------------------------------------ */

export interface FunnelChartProps {
  data: StagePoint[];
  title?: string;
  description?: string;
  loading?: boolean;
  error?: Error | null;
  className?: string;
  formatValue?: (value: number) => string;
  onStageClick?: (stage: StagePoint) => void;
  ariaLabel?: string;
}

/** Conversion funnel with tapered bars, stage totals and drop-off analysis. */
export function FunnelChart({
  data,
  title = "Conversion funnel",
  description,
  loading,
  error,
  className,
  formatValue = (value) => formatCompactNumber(value),
  onStageClick,
  ariaLabel = "Conversion funnel",
}: FunnelChartProps) {
  const max = Math.max(...data.map((stage) => stage.value), 1);
  const first = data[0]?.value ?? 0;

  return (
    <ChartCard
      title={title}
      description={description}
      ariaLabel={ariaLabel}
      loading={loading}
      error={error}
      empty={data.length === 0}
      className={className}
      footer={
        data.length > 1 ? (
          <p className="text-caption-1-regular text-text-tertiary">
            Overall conversion {formatPercent(percent(data[data.length - 1].value, first), 1)}
          </p>
        ) : undefined
      }
    >
      <ol className="flex flex-col gap-2">
        {data.map((stage, index) => {
          const width = clamp((stage.value / max) * 100, 4, 100);
          const next = data[index + 1];
          const conversion = next ? percent(next.value, stage.value) : null;
          const dropped = next ? stage.value - next.value : 0;
          return (
            <li key={stage.id ?? stage.label}>
              <button
                type="button"
                onClick={() => onStageClick?.(stage)}
                disabled={!onStageClick}
                className="flex w-full flex-col gap-1 rounded-lg text-start outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring disabled:cursor-default"
              >
                <span className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-body-2-medium text-text-primary">{stage.label}</span>
                  <span className="shrink-0 text-caption-1-regular text-text-tertiary tabular-nums">
                    {formatValue(stage.value)}
                    {first > 0 && ` · ${formatPercent(percent(stage.value, first), 0)}`}
                  </span>
                </span>
                <span
                  className="h-7 transition-[width] duration-500 ease-out motion-reduce:transition-none"
                  style={{
                    width: `${width}%`,
                    backgroundColor: chartColor(index),
                    clipPath: "polygon(0 0, 100% 0, calc(100% - 10px) 100%, 0 100%)",
                  }}
                />
              </button>
              {next && (
                <p className="mt-1 flex items-center gap-1 text-caption-1-regular text-text-tertiary">
                  <span aria-hidden>↓</span>
                  {formatPercent(conversion ?? 0, 1)} converted
                  <span className="text-text-placeholder">·</span>
                  {formatValue(dropped)} dropped off
                </p>
              )}
            </li>
          );
        })}
      </ol>
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ */
/* Stage bars                                                          */
/* ------------------------------------------------------------------ */

export interface StageBarsProps {
  data: StagePoint[];
  title?: string;
  description?: string;
  loading?: boolean;
  error?: Error | null;
  className?: string;
  formatValue?: (value: number) => string;
  onStageClick?: (stage: StagePoint) => void;
  ariaLabel?: string;
}

/** Pipeline stages as rounded bars with counts, shares and progression. */
export function StageBars({
  data,
  title = "Pipeline",
  description,
  loading,
  error,
  className,
  formatValue = (value) => formatCompactNumber(value),
  onStageClick,
  ariaLabel = "Pipeline stages",
}: StageBarsProps) {
  const max = Math.max(...data.map((stage) => stage.value), 1);
  const first = data[0]?.value ?? 0;

  return (
    <ChartCard
      title={title}
      description={description}
      ariaLabel={ariaLabel}
      loading={loading}
      error={error}
      empty={data.length === 0}
      className={className}
    >
      <ol className="flex flex-col gap-3">
        {data.map((stage, index) => {
          const share = percent(stage.value, first);
          return (
            <li key={stage.id ?? stage.label}>
              <button
                type="button"
                onClick={() => onStageClick?.(stage)}
                disabled={!onStageClick}
                className="flex w-full items-center gap-3 rounded-lg text-start outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring disabled:cursor-default"
              >
                <span className="w-24 shrink-0 truncate text-body-2-medium text-text-primary">
                  {stage.label}
                </span>
                <span className="relative h-6 flex-1 overflow-hidden rounded-full bg-chart-track">
                  <span
                    className="block h-full rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none"
                    style={{
                      width: `${clamp((stage.value / max) * 100, 2, 100)}%`,
                      backgroundColor: chartColor(index),
                    }}
                  />
                </span>
                <span className="w-24 shrink-0 text-end text-caption-1-regular text-text-tertiary tabular-nums">
                  {formatValue(stage.value)} · {share.toFixed(0)}%
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ */
/* Radar                                                               */
/* ------------------------------------------------------------------ */

export interface RadarSeries {
  key: string;
  label: string;
  color?: string;
}

export interface RadarChartProps {
  data: Array<Record<string, string | number>>;
  dimensionKey: string;
  series: RadarSeries[];
  variant?: "filled" | "dotted" | "line";
  title?: string;
  description?: string;
  loading?: boolean;
  error?: Error | null;
  className?: string;
  maxValue?: number;
  ariaLabel?: string;
}

/** Multi-dimension radar with filled, dotted or line-only datasets. */
export function RadarChart({
  data,
  dimensionKey,
  series,
  variant = "filled",
  title = "Profile",
  description,
  loading,
  error,
  className,
  maxValue,
  ariaLabel = "Radar chart",
}: RadarChartProps) {
  const max =
    maxValue ?? Math.max(...data.flatMap((row) => series.map((item) => Number(row[item.key] ?? 0))), 1);

  return (
    <ChartCard
      title={title}
      description={description}
      ariaLabel={ariaLabel}
      loading={loading}
      error={error}
      empty={data.length === 0 || series.length === 0}
      className={className}
      footer={
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {series.map((item, index) => (
            <span key={item.key} className="flex items-center gap-1.5 text-body-2-medium text-text-secondary">
              <span
                className="size-2 rounded-full"
                style={{ backgroundColor: item.color ?? chartColor(index) }}
                aria-hidden
              />
              {item.label}
            </span>
          ))}
        </div>
      }
    >
      <div role="img" aria-label={ariaLabel}>
        <ResponsiveContainer width="100%" height={260}>
          <RechartsRadarChart data={data} outerRadius="72%">
            <PolarGrid stroke={CHART_GRID} />
            <PolarAngleAxis dataKey={dimensionKey} tick={{ fontSize: 11, fill: CHART_AXIS }} />
            <PolarRadiusAxis domain={[0, max]} tick={false} axisLine={false} />
            {series.map((item, index) => {
              const color = item.color ?? chartColor(index);
              return (
                <Radar
                  key={item.key}
                  dataKey={item.key}
                  name={item.label}
                  stroke={color}
                  strokeWidth={2}
                  fill={variant === "line" ? "none" : color}
                  fillOpacity={variant === "filled" ? 0.22 : variant === "dotted" ? 0.08 : 0}
                  strokeDasharray={variant === "dotted" ? "2 4" : undefined}
                  dot={variant !== "filled" ? { r: 2, fill: color } : false}
                  animationDuration={450}
                />
              );
            })}
          </RechartsRadarChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ */
/* Radial gauges                                                       */
/* ------------------------------------------------------------------ */

export interface RadialMetric {
  key?: string;
  label: string;
  value: number;
  target?: number;
  color?: string;
  unit?: string;
}

export interface RadialChartProps {
  metrics: RadialMetric[];
  variant?: "ring" | "half";
  title?: string;
  description?: string;
  loading?: boolean;
  error?: Error | null;
  className?: string;
  formatValue?: (value: number) => string;
  ariaLabel?: string;
}

/** One or more circular gauges, full or half circle, with center values. */
export function RadialChart({
  metrics,
  variant = "ring",
  title = "Progress",
  description,
  loading,
  error,
  className,
  formatValue = (value) => formatCompactNumber(value),
  ariaLabel = "Radial gauges",
}: RadialChartProps) {
  return (
    <ChartCard
      title={title}
      description={description}
      ariaLabel={ariaLabel}
      loading={loading}
      error={error}
      empty={metrics.length === 0}
      className={className}
    >
      <div className="flex flex-wrap items-start justify-around gap-4">
        {metrics.map((metric, index) => {
          const target = metric.target ?? 100;
          const ratio = clamp(target === 0 ? 0 : metric.value / target, 0, 1);
          const color = metric.color ?? chartColor(index);
          const half = variant === "half";
          const size = 128;
          const stroke = 10;
          const radius = (size - stroke) / 2;
          const circumference = 2 * Math.PI * radius;
          const arc = half ? circumference / 2 : circumference;
          return (
            <div key={metric.key ?? metric.label} className="flex flex-col items-center gap-1">
              <svg
                viewBox={`0 0 ${size} ${half ? size / 2 + stroke : size}`}
                className="w-32"
                role="img"
                aria-label={`${metric.label}: ${formatValue(metric.value)} of ${formatValue(target)}`}
              >
                <g transform={half ? `rotate(-180 ${size / 2} ${size / 2})` : `rotate(-90 ${size / 2} ${size / 2})`}>
                  <circle
                    cx={size / 2}
                    cy={size / 2}
                    r={radius}
                    fill="none"
                    stroke={CHART_TRACK}
                    strokeWidth={stroke}
                    strokeLinecap="round"
                    strokeDasharray={half ? `${arc} ${circumference}` : undefined}
                  />
                  <circle
                    cx={size / 2}
                    cy={size / 2}
                    r={radius}
                    fill="none"
                    stroke={color}
                    strokeWidth={stroke}
                    strokeLinecap="round"
                    strokeDasharray={`${arc * ratio} ${circumference}`}
                    className="transition-[stroke-dasharray] duration-700 ease-out motion-reduce:transition-none"
                  />
                </g>
                <text
                  x="50%"
                  y={half ? "92%" : "48%"}
                  textAnchor="middle"
                  className="fill-text-primary text-title-3-semibold"
                >
                  {formatValue(metric.value)}
                </text>
                {!half && (
                  <text x="50%" y="60%" textAnchor="middle" className="fill-text-tertiary text-caption-1-regular">
                    {metric.unit ?? `${(ratio * 100).toFixed(0)}%`}
                  </text>
                )}
              </svg>
              <p className="text-body-2-medium text-text-primary">{metric.label}</p>
              {half && (
                <p className="text-caption-1-regular text-text-tertiary">
                  {(ratio * 100).toFixed(0)}% of {formatValue(target)}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ */
/* Scatter                                                             */
/* ------------------------------------------------------------------ */

export interface ScatterPoint {
  x: number;
  y: number;
  z?: number;
  label?: string;
}

export interface ScatterChartProps {
  data: ScatterPoint[];
  title?: string;
  description?: string;
  loading?: boolean;
  error?: Error | null;
  className?: string;
  xLabel?: string;
  yLabel?: string;
  bubble?: boolean;
  trendLine?: boolean;
  locale?: string;
  ariaLabel?: string;
}

/** Correlation scatter with bubble sizing and an optional trend line. */
export function ScatterChart({
  data,
  title = "Correlation",
  description,
  loading,
  error,
  className,
  xLabel = "X",
  yLabel = "Y",
  bubble = false,
  trendLine = false,
  locale,
  ariaLabel = "Scatter chart",
}: ScatterChartProps) {
  const trend = useMemo(() => {
    if (!trendLine || data.length < 2) return [];
    const { slope, intercept } = linearRegression(data.map((point) => ({ x: point.x, y: point.y })));
    const xs = data.map((point) => point.x);
    const min = Math.min(...xs);
    const max = Math.max(...xs);
    return [
      { x: min, y: slope * min + intercept },
      { x: max, y: slope * max + intercept },
    ];
  }, [data, trendLine]);

  return (
    <ChartCard
      title={title}
      description={description}
      ariaLabel={ariaLabel}
      loading={loading}
      error={error}
      empty={data.length === 0}
      className={className}
      footer={
        <p className="text-caption-1-regular text-text-tertiary">
          {data.length} points · {xLabel} vs {yLabel}
        </p>
      }
    >
      <div role="img" aria-label={ariaLabel}>
        <ResponsiveContainer width="100%" height={260}>
          <ComposedChart data={data} margin={{ top: 8, right: 12, bottom: 4, left: 0 }}>
            <CartesianGrid stroke={CHART_GRID} strokeDasharray="3 5" />
            <XAxis
              type="number"
              dataKey="x"
              name={xLabel}
              tickLine={false}
              axisLine={false}
              tick={{ fontSize: 11, fill: CHART_AXIS }}
              tickFormatter={(value: number) => formatCompactNumber(value, { locale })}
            />
            <YAxis
              type="number"
              dataKey="y"
              name={yLabel}
              width={44}
              tickLine={false}
              axisLine={false}
              tick={{ fontSize: 11, fill: CHART_AXIS }}
              tickFormatter={(value: number) => formatCompactNumber(value, { locale })}
            />
            {bubble && <ZAxis type="number" dataKey="z" range={[40, 320]} />}
            <Tooltip
              cursor={{ strokeDasharray: "3 3" }}
              content={(props) => (
                <ChartTooltip
                  {...(props as unknown as ChartTooltipProps)}
                  labelFormatter={() => `${xLabel} / ${yLabel}`}
                  formatter={(value) => formatCompactNumber(value, { locale })}
                />
              )}
            />
            <Scatter
              dataKey="y"
              name={yLabel}
              fill={chartColor(1)}
              fillOpacity={0.75}
              animationDuration={400}
            />
            {trend.length > 0 && (
              <Line
                data={trend}
                dataKey="y"
                name="Trend"
                stroke={chartColor(3)}
                strokeDasharray="5 4"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ */
/* Sankey / flow                                                       */
/* ------------------------------------------------------------------ */

export interface SankeyNode {
  id: string;
  label: string;
}

export interface SankeyChartProps {
  nodes: SankeyNode[];
  links: FlowLink[];
  title?: string;
  description?: string;
  loading?: boolean;
  error?: Error | null;
  className?: string;
  height?: number;
  formatValue?: (value: number) => string;
  ariaLabel?: string;
}

const NODE_WIDTH = 10;
const NODE_GAP = 14;
const PAD = 16;

/** Layered flow diagram: proportional, tinted links with hover details. */
export function SankeyChart({
  nodes,
  links,
  title = "Flow",
  description,
  loading,
  error,
  className,
  height = 280,
  formatValue = (value) => formatCompactNumber(value),
  ariaLabel = "Flow diagram",
}: SankeyChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const width = useChartDimensions(containerRef);
  const [hovered, setHovered] = useState<string | null>(null);

  const layout = useMemo(() => {
    if (width === 0 || nodes.length === 0) return null;
    const nodeIds = nodes.map((node) => node.id);
    const { columns } = layoutFlow(nodeIds, links);
    const columnCount = Math.max(columns.length, 1);
    const columnWidth = width / columnCount;

    const totals = new Map<string, number>();
    for (const node of nodeIds) {
      const incoming = sum(links.filter((link) => link.target === node).map((link) => link.value));
      const outgoing = sum(links.filter((link) => link.source === node).map((link) => link.value));
      totals.set(node, Math.max(incoming, outgoing));
    }

    const columnTotals = columns.map((column) => sum(column.map((node) => totals.get(node) ?? 0)));
    const maxColumnTotal = Math.max(...columnTotals, 1);
    const tallestColumn = Math.max(...columns.map((column) => Math.max(column.length - 1, 0)));
    const usableHeight = height - PAD * 2 - tallestColumn * NODE_GAP;
    const scale = usableHeight / maxColumnTotal;

    const positions = new Map<string, { x: number; y: number; height: number; value: number }>();
    columns.forEach((column, columnIndex) => {
      const columnHeight =
        sum(column.map((node) => (totals.get(node) ?? 0) * scale)) +
        Math.max(column.length - 1, 0) * NODE_GAP;
      let y = PAD + (height - PAD * 2 - columnHeight) / 2;
      for (const node of column) {
        const value = totals.get(node) ?? 0;
        positions.set(node, {
          x: columnIndex * columnWidth + columnWidth / 2 - NODE_WIDTH / 2,
          y,
          height: Math.max(value * scale, 2),
          value,
        });
        y += value * scale + NODE_GAP;
      }
    });

    const sourceOffsets = new Map<string, number>();
    const targetOffsets = new Map<string, number>();
    const ribbons = links
      .map((link, index) => {
        const source = positions.get(link.source);
        const target = positions.get(link.target);
        if (!source || !target) return null;
        const thickness = Math.max(link.value * scale, 1);
        const sourceY = source.y + (sourceOffsets.get(link.source) ?? 0);
        const targetY = target.y + (targetOffsets.get(link.target) ?? 0);
        sourceOffsets.set(link.source, (sourceOffsets.get(link.source) ?? 0) + thickness);
        targetOffsets.set(link.target, (targetOffsets.get(link.target) ?? 0) + thickness);
        const x0 = source.x + NODE_WIDTH;
        const x1 = target.x;
        const mid = (x0 + x1) / 2;
        const path = [
          `M ${x0} ${sourceY}`,
          `C ${mid} ${sourceY}, ${mid} ${targetY}, ${x1} ${targetY}`,
          `L ${x1} ${targetY + thickness}`,
          `C ${mid} ${targetY + thickness}, ${mid} ${sourceY + thickness}, ${x0} ${sourceY + thickness}`,
          "Z",
        ].join(" ");
        return { ...link, path, color: chartColor(index), id: `${link.source}-${link.target}-${index}` };
      })
      .filter((ribbon) => ribbon !== null);

    return { positions, ribbons };
  }, [nodes, links, width, height]);

  const nodeLabel = (id: string) => nodes.find((node) => node.id === id)?.label ?? id;
  const hoveredLink = layout?.ribbons.find((ribbon) => ribbon.id === hovered);

  return (
    <ChartCard
      title={title}
      description={description}
      ariaLabel={ariaLabel}
      loading={loading}
      error={error}
      empty={nodes.length === 0 || links.length === 0}
      className={className}
      footer={
        <p className="text-caption-1-regular text-text-tertiary">
          {hoveredLink
            ? `${nodeLabel(hoveredLink.source)} → ${nodeLabel(hoveredLink.target)}: ${formatValue(hoveredLink.value)}`
            : `${nodes.length} nodes · ${links.length} flows`}
        </p>
      }
    >
      <div ref={containerRef} className="relative w-full" style={{ height }} role="img" aria-label={ariaLabel}>
        {layout && width > 0 && (
          <svg width={width} height={height} onMouseLeave={() => setHovered(null)}>
            {layout.ribbons.map((ribbon) => (
              <path
                key={ribbon.id}
                d={ribbon.path}
                fill={tint(ribbon.color, hovered === ribbon.id ? 0.55 : 0.3)}
                className="transition-opacity"
                opacity={hovered && hovered !== ribbon.id ? 0.4 : 1}
                onMouseEnter={() => setHovered(ribbon.id)}
              >
                <title>{`${nodeLabel(ribbon.source)} → ${nodeLabel(ribbon.target)}: ${formatValue(ribbon.value)}`}</title>
              </path>
            ))}
            {[...layout.positions.entries()].map(([id, position], index) => {
              const anchorEnd = position.x > width * 0.7;
              return (
                <g key={id}>
                  <rect
                    x={position.x}
                    y={position.y}
                    width={NODE_WIDTH}
                    height={position.height}
                    rx={3}
                    fill={chartColor(index)}
                  />
                  <text
                    x={anchorEnd ? position.x - 5 : position.x + NODE_WIDTH + 5}
                    y={position.y + position.height / 2}
                    textAnchor={anchorEnd ? "end" : "start"}
                    dominantBaseline="middle"
                    className="fill-text-secondary text-[10px]"
                  >
                    {nodeLabel(id)}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
      </div>
    </ChartCard>
  );
}
