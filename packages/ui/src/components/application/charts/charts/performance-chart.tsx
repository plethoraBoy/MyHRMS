"use client";

import { RiArrowDownLine, RiArrowUpLine, RiSubtractLine } from "@remixicon/react";

import { Chip } from "@workspace/ui/components/base/badges/chip";

import { ChartCard } from "../core/chart-card";
import { CHART_TRACK, chartColor, clamp, formatPercent } from "../chart-utils";

export interface PerformanceBand {
  min: number;
  label: string;
  /** Any Chip color. */
  tone: "lime" | "yellow" | "rose" | "cyan" | "neutral" | "blue";
}

export interface PerformanceMetric {
  key?: string;
  label: string;
  value: number;
  target?: number;
  /** Change vs the previous review period, in points or percent. */
  delta?: number;
  description?: string;
  unit?: string;
}

export interface PerformanceScoreProps {
  /** Overall score, 0..maxScore. */
  score: number;
  maxScore?: number;
  label?: string;
  metrics: PerformanceMetric[];
  bands?: PerformanceBand[];
  title?: string;
  description?: string;
  loading?: boolean;
  error?: Error | null;
  className?: string;
  formatScore?: (score: number, max: number) => string;
  ariaLabel?: string;
}

const DEFAULT_BANDS: PerformanceBand[] = [
  { min: 0, label: "Needs attention", tone: "rose" },
  { min: 50, label: "Developing", tone: "yellow" },
  { min: 75, label: "Strong", tone: "lime" },
  { min: 90, label: "Outstanding", tone: "blue" },
];

function bandFor(score: number, bands: PerformanceBand[]): PerformanceBand {
  return [...bands].sort((a, b) => a.min - b.min).reduce(
    (active, band) => (score >= band.min ? band : active),
    bands[0],
  );
}

/**
 * Performance Score: one radial score for a review cycle with the
 * underlying metrics (goals, engagement, reviews) broken out beside it.
 */
export function PerformanceScore({
  score,
  maxScore = 100,
  label = "Overall performance",
  metrics,
  bands = DEFAULT_BANDS,
  title = "Performance score",
  description,
  loading,
  error,
  className,
  formatScore = (value, max) => `${Math.round((value / max) * 100)}`,
  ariaLabel = "Performance score",
}: PerformanceScoreProps) {
  const ratio = clamp(maxScore === 0 ? 0 : score / maxScore, 0, 1);
  const band = bandFor((score / maxScore) * 100, bands);
  const size = 148;
  const stroke = 12;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;

  return (
    <ChartCard
      title={title}
      description={description}
      ariaLabel={ariaLabel}
      loading={loading}
      error={error}
      empty={metrics.length === 0 && score === 0}
      className={className}
      footer={
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-caption-1-regular text-text-tertiary">
          {bands.map((item) => (
            <span key={item.label} className="flex items-center gap-1">
              <span
                className="size-1.5 rounded-full"
                style={{ backgroundColor: chartColor(bands.indexOf(item)) }}
                aria-hidden
              />
              {item.label} ({item.min}+)
            </span>
          ))}
        </div>
      }
    >
      <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-start">
        <div className="flex shrink-0 flex-col items-center gap-2">
          <svg viewBox={`0 0 ${size} ${size}`} className="size-36" role="img" aria-label={`${label}: ${formatScore(score, maxScore)}`}>
            <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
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
                stroke={chartColor(0)}
                strokeWidth={stroke}
                strokeLinecap="round"
                strokeDasharray={`${circumference * ratio} ${circumference}`}
                className="transition-[stroke-dasharray] duration-700 ease-out motion-reduce:transition-none"
              />
            </g>
            <text x="50%" y="46%" textAnchor="middle" className="fill-text-primary text-title-1-medium">
              {formatScore(score, maxScore)}
            </text>
            <text x="50%" y="58%" textAnchor="middle" className="fill-text-tertiary text-caption-1-regular">
              of {maxScore}
            </text>
          </svg>
          <div className="flex flex-col items-center gap-1">
            <p className="text-body-2-medium text-text-secondary">{label}</p>
            <Chip variant="bold" color={band.tone}>
              {band.label}
            </Chip>
          </div>
        </div>

        <ul className="flex w-full min-w-0 flex-col divide-y divide-separator-border">
          {metrics.map((metric) => {
            const share = metric.target ? clamp((metric.value / metric.target) * 100, 0, 100) : clamp(metric.value, 0, 100);
            return (
              <li key={metric.key ?? metric.label} className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0">
                <div className="flex items-center justify-between gap-3">
                  <span className="truncate text-body-2-medium text-text-primary">{metric.label}</span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    <span className="text-body-2-medium text-text-secondary tabular-nums">
                      {metric.value.toLocaleString()}
                      {metric.unit ? ` ${metric.unit}` : ""}
                    </span>
                    {metric.delta !== undefined && (
                      <span
                        className={
                          metric.delta > 0
                            ? "flex items-center text-caption-1-medium text-status-lime-text"
                            : metric.delta < 0
                              ? "flex items-center text-caption-1-medium text-status-rose-text"
                              : "flex items-center text-caption-1-medium text-text-tertiary"
                        }
                      >
                        {metric.delta > 0 ? (
                          <RiArrowUpLine className="size-3" aria-hidden />
                        ) : metric.delta < 0 ? (
                          <RiArrowDownLine className="size-3" aria-hidden />
                        ) : (
                          <RiSubtractLine className="size-3" aria-hidden />
                        )}
                        {Math.abs(metric.delta)}
                      </span>
                    )}
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-chart-track">
                  <div
                    className="h-full rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none"
                    style={{ width: `${share}%`, backgroundColor: chartColor(metrics.indexOf(metric)) }}
                  />
                </div>
                <div className="flex items-center justify-between gap-3">
                  {metric.description && (
                    <p className="truncate text-caption-1-regular text-text-tertiary">{metric.description}</p>
                  )}
                  {metric.target !== undefined && (
                    <p className="shrink-0 text-caption-1-regular text-text-tertiary tabular-nums">
                      {formatPercent(share, 0)} of {metric.target.toLocaleString()}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </ChartCard>
  );
}
