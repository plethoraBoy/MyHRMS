import type { ValueFormatOptions } from "./chart-types";

/* ------------------------------------------------------------------ */
/* Formatting                                                          */
/* ------------------------------------------------------------------ */

const DEFAULT_LOCALE: string | undefined = undefined;

export function formatCompactNumber(value: number, options: ValueFormatOptions = {}): string {
  const { locale = DEFAULT_LOCALE, maximumFractionDigits = 1 } = options;
  return new Intl.NumberFormat(locale, {
    notation: "compact",
    maximumFractionDigits,
  }).format(value);
}

export function formatNumber(value: number, options: ValueFormatOptions = {}): string {
  const { locale = DEFAULT_LOCALE, maximumFractionDigits = 0 } = options;
  return new Intl.NumberFormat(locale, { maximumFractionDigits }).format(value);
}

export function formatCurrency(
  value: number,
  options: ValueFormatOptions & { compact?: boolean } = {},
): string {
  const { locale = DEFAULT_LOCALE, currency = "INR", maximumFractionDigits = 0, compact = false } = options;
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    notation: compact ? "compact" : "standard",
    maximumFractionDigits,
  }).format(value);
}

export function formatPercent(value: number, digits = 0): string {
  return `${value.toFixed(digits)}%`;
}

/** 95 -> "1h 35m"; 45 -> "45m". */
export function formatDuration(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const hours = Math.floor(safe / 60);
  const rest = safe % 60;
  return hours > 0 ? `${hours}h ${rest}m` : `${rest}m`;
}

/** Thousands separators plus an optional noun: 1892 -> "1,892 employees". */
export function formatCount(value: number, noun?: string, plural?: string): string {
  const text = formatNumber(value);
  if (!noun) return text;
  const word = value === 1 ? noun : (plural ?? `${noun}s`);
  return `${text} ${word}`;
}

export function formatShortDate(value: string, locale?: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(locale, { day: "numeric", month: "short" });
}

export function formatMonth(value: string, locale?: string): string {
  const date = new Date(`${value.slice(0, 7)}-01T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(locale, { month: "short", year: "2-digit" });
}

export function formatWeekday(value: string, locale?: string): string {
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(locale, { weekday: "short" });
}

/* ------------------------------------------------------------------ */
/* Colors                                                              */
/* ------------------------------------------------------------------ */

/**
 * Semantic chart palette. Every entry is a CSS custom property from the
 * BoardUI theme, so charts follow light/dark and accent changes without
 * any JavaScript theme branch.
 */
export const CHART_PALETTE = [
  "var(--color-chart-1-active)",
  "var(--color-chart-2-active)",
  "var(--color-chart-3-active)",
  "var(--color-chart-4-active)",
  "var(--color-chart-5-active)",
  "var(--color-chart-6-active)",
  "var(--color-chart-7-active)",
  "var(--color-chart-8-active)",
  "var(--color-chart-9-active)",
] as const;

export function chartColor(index: number): string {
  return CHART_PALETTE[((index % CHART_PALETTE.length) + CHART_PALETTE.length) % CHART_PALETTE.length];
}

export const CHART_AXIS = "var(--color-text-tertiary)";
export const CHART_GRID = "var(--color-separator-border)";
export const CHART_CURSOR = "var(--color-chart-cursor)";
export const CHART_TRACK = "var(--color-chart-track)";
export const CHART_NEUTRAL = "var(--color-chart-neutral)";
export const CHART_SURFACE = "var(--color-background-primary-default)";
export const CHART_POSITIVE = "var(--color-status-lime-text)";
export const CHART_NEGATIVE = "var(--color-status-rose-text)";

/** Continuous ramp for heatmaps; intensity is clamped to 0..1. */
export function heatColor(intensity: number): string {
  const pct = Math.round(Math.min(1, Math.max(0, intensity)) * 100);
  if (pct === 0) return "var(--color-background-tertiary-default)";
  return `color-mix(in oklab, var(--color-chart-1-active) ${Math.max(12, pct)}%, var(--color-background-tertiary-default))`;
}

/** A tinted translucent fill for area charts and sankey links. */
export function tint(color: string, opacity = 0.24): string {
  return `color-mix(in oklab, ${color} ${Math.round(opacity * 100)}%, transparent)`;
}

/* ------------------------------------------------------------------ */
/* Calculations                                                        */
/* ------------------------------------------------------------------ */

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** The hovered datum Recharts hands to a chart-level onClick handler. */
export function activePayload<T>(state: unknown): T | undefined {
  const payload = (state as { activePayload?: Array<{ payload?: T }> } | null)?.activePayload;
  return payload?.[0]?.payload;
}

export function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

export function average(values: number[]): number {
  return values.length === 0 ? 0 : sum(values) / values.length;
}

export function percent(part: number, total: number): number {
  return total === 0 ? 0 : (part / total) * 100;
}

export function growthRate(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

/** Rounds an axis maximum up to a readable 1/2/5 × power-of-ten step. */
export function niceMax(value: number, tickCount = 4): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  const rough = value / tickCount;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const normalized = rough / magnitude;
  const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return step * magnitude * tickCount;
}

export function niceTicks(max: number, tickCount = 4): number[] {
  return Array.from({ length: tickCount + 1 }, (_, index) => (max / tickCount) * index);
}

/** Converts absolute series values into 0..100 shares per row. */
export function toPercentStack<T extends Record<string, number | string | null | undefined>>(
  rows: T[],
  keys: string[],
): Array<Record<string, number>> {
  return rows.map((row) => {
    const total = sum(keys.map((key) => Number(row[key] ?? 0)));
    return Object.fromEntries(
      keys.map((key) => [key, total === 0 ? 0 : (Number(row[key] ?? 0) / total) * 100]),
    );
  });
}

export function movingAverage(values: number[], window = 3): number[] {
  return values.map((_, index) => {
    const start = Math.max(0, index - window + 1);
    return average(values.slice(start, index + 1));
  });
}

export function groupBy<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = key(row);
    const list = groups.get(group) ?? [];
    list.push(row);
    groups.set(group, list);
  }
  return groups;
}

/** Simple least-squares line for scatter trend lines. */
export function linearRegression(points: Array<{ x: number; y: number }>): {
  slope: number;
  intercept: number;
} {
  if (points.length < 2) return { slope: 0, intercept: points[0]?.y ?? 0 };
  const n = points.length;
  const sumX = sum(points.map((point) => point.x));
  const sumY = sum(points.map((point) => point.y));
  const sumXY = sum(points.map((point) => point.x * point.y));
  const sumXX = sum(points.map((point) => point.x * point.x));
  const denominator = n * sumXX - sumX * sumX;
  if (denominator === 0) return { slope: 0, intercept: sumY / n };
  const slope = (n * sumXY - sumX * sumY) / denominator;
  return { slope, intercept: (sumY - slope * sumX) / n };
}

/** Lays out a flow diagram into ordered columns. */
export function layoutFlow(
  nodes: string[],
  links: Array<{ source: string; target: string; value: number }>,
): { columns: string[][]; columnOf: Map<string, number> } {
  const incoming = new Map<string, number>();
  const outgoing = new Map<string, number>();
  for (const link of links) {
    outgoing.set(link.source, (outgoing.get(link.source) ?? 0) + link.value);
    incoming.set(link.target, (incoming.get(link.target) ?? 0) + link.value);
  }
  const columnOf = new Map<string, number>();
  for (const node of nodes) {
    if (!incoming.has(node)) columnOf.set(node, 0);
  }
  let guard = nodes.length + 1;
  while (columnOf.size < nodes.length && guard-- > 0) {
    for (const link of links) {
      const source = columnOf.get(link.source);
      if (source === undefined) continue;
      const current = columnOf.get(link.target);
      if (current === undefined || current < source + 1) columnOf.set(link.target, source + 1);
    }
    for (const node of nodes) {
      if (columnOf.has(node)) continue;
      if (!incoming.has(node)) columnOf.set(node, 0);
    }
  }
  for (const node of nodes) {
    if (!columnOf.has(node)) columnOf.set(node, (outgoing.get(node) ?? 0) > 0 ? 1 : 0);
  }
  const columns: string[][] = [];
  for (const node of nodes) {
    const column = columnOf.get(node) ?? 0;
    (columns[column] ??= []).push(node);
  }
  return { columns: columns.filter(Boolean), columnOf };
}
