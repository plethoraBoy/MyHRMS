import type { ReactNode } from "react";

/** Time granularity shared by every period-aware chart. */
export type ChartPeriod = "day" | "week" | "month" | "quarter" | "year" | "custom";

export interface ChartPeriodOption {
  value: ChartPeriod;
  label: string;
}

/** A named data series inside a multi-series chart. */
export interface ChartSeries {
  key: string;
  label: string;
  /** CSS color; falls back to the semantic chart palette by index. */
  color?: string;
  /** Optional unit suffix shown in tooltips, e.g. "days". */
  unit?: string;
}

/** Generic category/value point used by bar lists, funnels and stage bars. */
export interface CategoryPoint {
  id?: string;
  label: string;
  value: number;
  /** Secondary value rendered beside the primary one. */
  secondary?: number;
  color?: string;
  description?: string;
}

export interface LegendItem {
  key: string;
  label: string;
  color: string;
  value?: ReactNode;
}

/** Props every chart accepts, so dashboards can configure them uniformly. */
export interface BaseChartProps<T> {
  title?: string;
  description?: string;
  data: T[];
  loading?: boolean;
  error?: Error | null;
  /** Body height in pixels; charts are responsive in width. */
  height?: number;
  period?: ChartPeriod;
  onPeriodChange?: (period: ChartPeriod) => void;
  comparison?: boolean;
  onDataPointClick?: (point: T) => void;
  className?: string;
  /** Accessible summary read by screen readers in place of the drawing. */
  ariaLabel?: string;
}

export interface ValueFormatOptions {
  /** BCP 47 locale; the browser locale when omitted. */
  locale?: string;
  currency?: string;
  maximumFractionDigits?: number;
}

/** One day-of-matrix cell (heatmaps). */
export interface MatrixCell {
  x: string;
  y: string;
  value: number;
}

/** One weighted link in a flow diagram. */
export interface FlowLink {
  source: string;
  target: string;
  value: number;
}

/** One stage of a funnel / pipeline. */
export interface StagePoint {
  id?: string;
  label: string;
  value: number;
  description?: string;
}
