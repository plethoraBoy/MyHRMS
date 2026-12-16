"use client";

import { useId, useMemo } from "react";
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { ChartCard } from "../core/chart-card";
import { ChartExportMenu, ChartPeriodSelector } from "../core/chart-controls";
import { ChartLegend } from "../core/chart-legend";
import { ChartMetric } from "../core/chart-metric";
import { ChartTooltip, type ChartTooltipProps } from "../core/chart-tooltip";
import { useChartContainerRef, useChartExport, useSeriesVisibility } from "../chart-hooks";
import type { BaseChartProps } from "../chart-types";
import {
  CHART_AXIS,
  CHART_CURSOR,
  CHART_GRID,
  CHART_NEUTRAL,
  activePayload,
  average,
  chartColor,
  formatCompactNumber,
  formatCurrency,
  growthRate,
  niceMax,
  sum,
} from "../chart-utils";

export interface RevenuePoint {
  label: string;
  current: number;
  previous: number;
}

export interface RevenueChartProps extends BaseChartProps<RevenuePoint> {
  currency?: string;
  locale?: string;
  currentLabel?: string;
  previousLabel?: string;
}

/**
 * Revenue Chart: the current period as a smooth filled area with the
 * comparison period as a dashed line behind it. Currency formatting is
 * shared with payroll and every other money chart.
 */
export function RevenueChart({
  data,
  title = "Revenue",
  description,
  loading,
  error,
  height = 240,
  period,
  onPeriodChange,
  currency = "INR",
  locale,
  currentLabel = "This period",
  previousLabel = "Previous period",
  onDataPointClick,
  className,
  ariaLabel,
}: RevenueChartProps) {
  const gradientId = useId();
  const containerRef = useChartContainerRef();
  const { exportCsv, exportPng } = useChartExport({
    filename: "revenue-chart",
    csvHeader: ["Period", currentLabel, previousLabel],
    csvRows: data.map((point) => [point.label, point.current, point.previous]),
    containerRef,
  });

  const total = useMemo(() => sum(data.map((point) => point.current)), [data]);
  const previousTotal = useMemo(() => sum(data.map((point) => point.previous)), [data]);
  const delta = growthRate(total, previousTotal);
  const yMax = useMemo(
    () => niceMax(Math.max(...data.map((point) => Math.max(point.current, point.previous)), 0)),
    [data],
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
      actions={
        <>
          {onPeriodChange && <ChartPeriodSelector value={period ?? "month"} onChange={onPeriodChange} />}
          <ChartExportMenu onExportCsv={exportCsv} onExportPng={exportPng} />
        </>
      }
      footer={
        <ChartLegend
          items={[
            { key: "current", label: currentLabel, color: chartColor(1) },
            { key: "previous", label: previousLabel, color: CHART_NEUTRAL },
          ]}
        />
      }
    >
      <div className="flex flex-col gap-3">
        <ChartMetric
          label="Total"
          value={formatCurrency(total, { currency, locale, compact: true })}
          delta={delta}
          comparison={`${formatCurrency(previousTotal, { currency, locale, compact: true })} ${previousLabel.toLowerCase()}`}
        />
        <div ref={containerRef} role="img" aria-label={ariaLabel ?? `${title} chart`}>
          <ResponsiveContainer width="100%" height={height} debounce={120}>
            <ComposedChart
              data={data}
              accessibilityLayer
              margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
              onClick={(state) => {
                const point = activePayload<RevenuePoint>(state);
                if (point) onDataPointClick?.(point);
              }}
            >
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={chartColor(1)} stopOpacity={0.32} />
                  <stop offset="100%" stopColor={chartColor(1)} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke={CHART_GRID} strokeDasharray="3 5" />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                tickMargin={10}
                interval="preserveStartEnd"
                tick={{ fontSize: 12, fill: CHART_AXIS }}
              />
              <YAxis
                width={48}
                domain={[0, yMax]}
                tickCount={4}
                tickLine={false}
                axisLine={false}
                tickFormatter={(value: number) => formatCompactNumber(value)}
                tick={{ fontSize: 12, fill: CHART_AXIS }}
              />
              <Tooltip
                cursor={{ stroke: CHART_CURSOR, strokeDasharray: "4 4" }}
                content={(props) => (
                  <ChartTooltip
                    {...(props as unknown as ChartTooltipProps)}
                    formatter={(value) => formatCurrency(value, { currency, locale })}
                  />
                )}
              />
              <Line
                type="monotone"
                dataKey="previous"
                name={previousLabel}
                stroke={CHART_NEUTRAL}
                strokeWidth={2}
                strokeDasharray="5 5"
                dot={false}
                animationDuration={450}
              />
              <Area
                type="monotone"
                dataKey="current"
                name={currentLabel}
                stroke="none"
                fill={`url(#${gradientId})`}
                animationDuration={450}
              />
              <Line
                type="monotone"
                dataKey="current"
                name={currentLabel}
                stroke={chartColor(1)}
                strokeWidth={2.5}
                dot={false}
                activeDot={{ r: 4, strokeWidth: 2 }}
                animationDuration={450}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ */

export interface AreaSeriesPoint {
  label: string;
  [key: string]: string | number;
}

export type AreaVariant = "stacked" | "overlap" | "percent";

export interface AreaChartProps extends BaseChartProps<AreaSeriesPoint> {
  series: { key: string; label: string; color?: string }[];
  variant?: AreaVariant;
  locale?: string;
}

/** Area Chart: stacked, overlapping or 100% shares with toggleable series. */
export function AreaChart({
  data,
  series,
  variant = "stacked",
  title = "Trend",
  description,
  loading,
  error,
  height = 240,
  locale,
  onDataPointClick,
  className,
  ariaLabel,
}: AreaChartProps) {
  const containerRef = useChartContainerRef();
  const keys = useMemo(() => series.map((item) => item.key), [series]);
  const visibility = useSeriesVisibility(keys);
  const normalized = useMemo(() => {
    if (variant !== "percent") return data;
    return data.map((row) => {
      const total = sum(keys.map((key) => Number(row[key] ?? 0)));
      return {
        ...row,
        ...Object.fromEntries(
          keys.map((key) => [key, total === 0 ? 0 : (Number(row[key] ?? 0) / total) * 100]),
        ),
      };
    });
  }, [data, keys, variant]);

  const { exportCsv, exportPng } = useChartExport({
    filename: "area-chart",
    csvHeader: ["Period", ...series.map((item) => item.label)],
    csvRows: data.map((row) => [row.label, ...keys.map((key) => row[key])]),
    containerRef,
  });

  return (
    <ChartCard
      title={title}
      description={description}
      ariaLabel={ariaLabel ?? title}
      loading={loading}
      error={error}
      empty={data.length === 0 || series.length === 0}
      height={height}
      className={className}
      actions={<ChartExportMenu onExportCsv={exportCsv} onExportPng={exportPng} />}
      footer={
        <ChartLegend
          items={series.map((item, index) => ({
            key: item.key,
            label: item.label,
            color: item.color ?? chartColor(index),
          }))}
          hidden={visibility.hidden}
          onToggle={visibility.toggle}
        />
      }
    >
      <div ref={containerRef} role="img" aria-label={ariaLabel ?? `${title} area chart`}>
        <ResponsiveContainer width="100%" height={height} debounce={120}>
          <ComposedChart
            data={normalized}
            accessibilityLayer
            margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
            onClick={(state) => {
              const point = activePayload<AreaSeriesPoint>(state);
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
              tick={{ fontSize: 12, fill: CHART_AXIS }}
            />
            <YAxis
              width={48}
              tickLine={false}
              axisLine={false}
              domain={variant === "percent" ? [0, 100] : ["auto", "auto"]}
              tickFormatter={(value: number) =>
                variant === "percent" ? `${Math.round(value)}%` : formatCompactNumber(value, { locale })
              }
              tick={{ fontSize: 12, fill: CHART_AXIS }}
            />
            <Tooltip
              cursor={{ stroke: CHART_CURSOR, strokeDasharray: "4 4" }}
              content={(props) => (
                <ChartTooltip
                  {...(props as unknown as ChartTooltipProps)}
                  formatter={(value) =>
                    variant === "percent" ? `${value.toFixed(1)}%` : formatCompactNumber(value, { locale })
                  }
                />
              )}
            />
            {series.filter((item) => visibility.isVisible(item.key)).map((item) => {
              const index = series.indexOf(item);
              return (
                <Area
                  key={item.key}
                  type="monotone"
                  dataKey={item.key}
                  name={item.label}
                  stackId={variant === "overlap" ? undefined : "1"}
                  stroke={item.color ?? chartColor(index)}
                  strokeWidth={2}
                  fill={item.color ?? chartColor(index)}
                  fillOpacity={variant === "overlap" ? 0.18 : 0.32}
                  animationDuration={450}
                />
              );
            })}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ */

export interface ComboPoint {
  label: string;
  bar: number;
  line: number;
}

export interface ComboChartProps extends BaseChartProps<ComboPoint> {
  barLabel?: string;
  lineLabel?: string;
  barUnit?: string;
  lineUnit?: string;
  barColor?: string;
  lineColor?: string;
  locale?: string;
}

/** Combo Chart: bars and a line on independent Y axes and metric units. */
export function ComboChart({
  data,
  title = "Volume vs rate",
  description,
  loading,
  error,
  height = 240,
  barLabel = "Volume",
  lineLabel = "Rate",
  barUnit,
  lineUnit,
  barColor,
  lineColor,
  locale,
  onDataPointClick,
  className,
  ariaLabel,
}: ComboChartProps) {
  const containerRef = useChartContainerRef();
  const bar = barColor ?? chartColor(3);
  const line = lineColor ?? chartColor(0);
  const { exportCsv, exportPng } = useChartExport({
    filename: "combo-chart",
    csvHeader: ["Period", barLabel, lineLabel],
    csvRows: data.map((row) => [row.label, row.bar, row.line]),
    containerRef,
  });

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
      actions={<ChartExportMenu onExportCsv={exportCsv} onExportPng={exportPng} />}
      footer={
        <ChartLegend
          items={[
            { key: "bar", label: barLabel, color: bar },
            { key: "line", label: lineLabel, color: line },
          ]}
        />
      }
    >
      <div ref={containerRef} role="img" aria-label={ariaLabel ?? `${title} combo chart`}>
        <ResponsiveContainer width="100%" height={height} debounce={120}>
          <ComposedChart
            data={data}
            accessibilityLayer
            margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
            onClick={(state) => {
              const point = activePayload<ComboPoint>(state);
              if (point) onDataPointClick?.(point);
            }}
          >
            <CartesianGrid vertical={false} stroke={CHART_GRID} strokeDasharray="3 5" />
            <XAxis
              dataKey="label"
              tickLine={false}
              axisLine={false}
              tickMargin={10}
              tick={{ fontSize: 12, fill: CHART_AXIS }}
            />
            <YAxis
              yAxisId="bar"
              width={48}
              tickLine={false}
              axisLine={false}
              tickFormatter={(value: number) => formatCompactNumber(value, { locale })}
              tick={{ fontSize: 12, fill: CHART_AXIS }}
            />
            <YAxis
              yAxisId="line"
              orientation="right"
              width={44}
              tickLine={false}
              axisLine={false}
              tickFormatter={(value: number) => formatCompactNumber(value, { locale })}
              tick={{ fontSize: 12, fill: CHART_AXIS }}
            />
            <Tooltip
              cursor={{ fill: "var(--color-background-secondary-hover)", opacity: 0.5 }}
              content={(props) => (
                <ChartTooltip
                  {...(props as unknown as ChartTooltipProps)}
                  formatter={(value, name) => {
                    const unit = name === barLabel ? barUnit : lineUnit;
                    return `${formatCompactNumber(value, { locale })}${unit ? ` ${unit}` : ""}`;
                  }}
                />
              )}
            />
            <Bar
              yAxisId="bar"
              dataKey="bar"
              name={barLabel}
              fill={bar}
              radius={[6, 6, 0, 0]}
              maxBarSize={36}
              animationDuration={450}
            />
            <Line
              yAxisId="line"
              type="monotone"
              dataKey="line"
              name={lineLabel}
              stroke={line}
              strokeWidth={2.5}
              dot={{ r: 3, strokeWidth: 0, fill: line }}
              activeDot={{ r: 5 }}
              animationDuration={450}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ */

export interface EarningsPoint {
  label: string;
  net: number;
  gross?: number;
}

export interface EarningsChartProps extends BaseChartProps<EarningsPoint> {
  currency?: string;
  locale?: string;
  netLabel?: string;
  grossLabel?: string;
}

/** Earnings Chart: period-switchable money totals with growth and compare. */
export function EarningsChart({
  data,
  title = "Earnings",
  description,
  loading,
  error,
  height = 240,
  period,
  onPeriodChange,
  currency = "INR",
  locale,
  netLabel = "Net",
  grossLabel = "Gross",
  className,
  ariaLabel,
}: EarningsChartProps) {
  const containerRef = useChartContainerRef();
  const hasGross = data.some((point) => point.gross !== undefined);
  const netTotal = sum(data.map((point) => point.net));
  const grossTotal = sum(data.map((point) => point.gross ?? 0));
  const half = Math.floor(data.length / 2);
  const previous = sum(data.slice(0, half).map((point) => point.net));
  const current = sum(data.slice(half).map((point) => point.net));
  const delta = growthRate(current, previous);

  const { exportCsv, exportPng } = useChartExport({
    filename: "earnings-chart",
    csvHeader: ["Period", netLabel, ...(hasGross ? [grossLabel] : [])],
    csvRows: data.map((row) => [row.label, row.net, ...(hasGross ? [row.gross ?? 0] : [])]),
    containerRef,
  });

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
      actions={
        <>
          {onPeriodChange && <ChartPeriodSelector value={period ?? "month"} onChange={onPeriodChange} />}
          <ChartExportMenu onExportCsv={exportCsv} onExportPng={exportPng} />
        </>
      }
      footer={
        <ChartLegend
          items={[
            { key: "net", label: netLabel, color: chartColor(1) },
            ...(hasGross ? [{ key: "gross", label: grossLabel, color: chartColor(4) }] : []),
          ]}
        />
      }
    >
      <div className="flex flex-col gap-3">
        <ChartMetric
          label={netLabel}
          value={formatCurrency(netTotal, { currency, locale, compact: true })}
          delta={delta}
          comparison={
            hasGross
              ? `${grossLabel} ${formatCurrency(grossTotal, { currency, locale, compact: true })}`
              : undefined
          }
        />
        <div ref={containerRef} role="img" aria-label={ariaLabel ?? `${title} earnings chart`}>
          <ResponsiveContainer width="100%" height={height} debounce={120}>
            <ComposedChart data={data} accessibilityLayer margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke={CHART_GRID} strokeDasharray="3 5" />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                tickMargin={10}
                interval="preserveStartEnd"
                tick={{ fontSize: 12, fill: CHART_AXIS }}
              />
              <YAxis
                width={48}
                tickLine={false}
                axisLine={false}
                tickFormatter={(value: number) => formatCompactNumber(value, { locale })}
                tick={{ fontSize: 12, fill: CHART_AXIS }}
              />
              <Tooltip
                cursor={{ fill: "var(--color-background-secondary-hover)", opacity: 0.5 }}
                content={(props) => (
                  <ChartTooltip
                    {...(props as unknown as ChartTooltipProps)}
                    formatter={(value) => formatCurrency(value, { currency, locale })}
                  />
                )}
              />
              {hasGross && (
                <Bar
                  dataKey="gross"
                  name={grossLabel}
                  fill={chartColor(4)}
                  fillOpacity={0.35}
                  radius={[6, 6, 0, 0]}
                  maxBarSize={28}
                  animationDuration={450}
                />
              )}
              <Bar
                dataKey="net"
                name={netLabel}
                fill={chartColor(1)}
                radius={[6, 6, 0, 0]}
                maxBarSize={28}
                animationDuration={450}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ */

export interface LineSeriesPoint {
  label: string;
  [key: string]: string | number;
}

export interface LineChartProps extends BaseChartProps<LineSeriesPoint> {
  series: { key: string; label: string; color?: string }[];
  /** `smooth` draws monotone curves, `sharp` straight segments. */
  curve?: "smooth" | "sharp";
  showArea?: boolean;
  locale?: string;
}

/** Line Chart: multi-series, smooth or sharp, optional area fill. */
export function LineChart({
  data,
  series,
  curve = "smooth",
  showArea = false,
  title = "Trend",
  description,
  loading,
  error,
  height = 240,
  locale,
  onDataPointClick,
  className,
  ariaLabel,
}: LineChartProps) {
  const containerRef = useChartContainerRef();
  const visibility = useSeriesVisibility(series.map((item) => item.key));
  const { exportCsv, exportPng } = useChartExport({
    filename: "line-chart",
    csvHeader: ["Period", ...series.map((item) => item.label)],
    csvRows: data.map((row) => [row.label, ...series.map((item) => row[item.key])]),
    containerRef,
  });

  return (
    <ChartCard
      title={title}
      description={description}
      ariaLabel={ariaLabel ?? title}
      loading={loading}
      error={error}
      empty={data.length === 0 || series.length === 0}
      height={height}
      className={className}
      actions={<ChartExportMenu onExportCsv={exportCsv} onExportPng={exportPng} />}
      footer={
        <ChartLegend
          items={series.map((item, index) => ({
            key: item.key,
            label: item.label,
            color: item.color ?? chartColor(index),
          }))}
          hidden={visibility.hidden}
          onToggle={visibility.toggle}
        />
      }
    >
      <div ref={containerRef} role="img" aria-label={ariaLabel ?? `${title} line chart`}>
        <ResponsiveContainer width="100%" height={height} debounce={120}>
          <ComposedChart
            data={data}
            accessibilityLayer
            margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
            onClick={(state) => {
              const point = activePayload<LineSeriesPoint>(state);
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
              tick={{ fontSize: 12, fill: CHART_AXIS }}
            />
            <YAxis
              width={48}
              tickLine={false}
              axisLine={false}
              tickFormatter={(value: number) => formatCompactNumber(value, { locale })}
              tick={{ fontSize: 12, fill: CHART_AXIS }}
            />
            <Tooltip
              cursor={{ stroke: CHART_CURSOR, strokeDasharray: "4 4" }}
              content={(props) => (
                <ChartTooltip
                  {...(props as unknown as ChartTooltipProps)}
                  formatter={(value) => formatCompactNumber(value, { locale })}
                />
              )}
            />
            {series.filter((item) => visibility.isVisible(item.key)).map((item) => {
              const index = series.indexOf(item);
              return showArea ? (
                <Area
                  key={item.key}
                  type={curve === "smooth" ? "monotone" : "linear"}
                  dataKey={item.key}
                  name={item.label}
                  stroke={item.color ?? chartColor(index)}
                  strokeWidth={2.25}
                  fill={item.color ?? chartColor(index)}
                  fillOpacity={0.12}
                  dot={false}
                  activeDot={{ r: 4 }}
                  animationDuration={450}
                />
              ) : (
                <Line
                  key={item.key}
                  type={curve === "smooth" ? "monotone" : "linear"}
                  dataKey={item.key}
                  name={item.label}
                  stroke={item.color ?? chartColor(index)}
                  strokeWidth={2.25}
                  dot={false}
                  activeDot={{ r: 4 }}
                  animationDuration={450}
                />
              );
            })}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}
