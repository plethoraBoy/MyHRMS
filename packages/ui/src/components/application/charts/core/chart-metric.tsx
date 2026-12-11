import type { ReactNode } from "react";
import { RiArrowDownLine, RiArrowUpLine } from "@remixicon/react";

import { Chip } from "@workspace/ui/components/base/badges/chip";
import { cx } from "@workspace/ui/utils/cx";

export interface ChartMetricProps {
  label?: ReactNode;
  value: ReactNode;
  /** Percentage change; positive renders lime, negative rose, null neutral. */
  delta?: number | null;
  deltaLabel?: ReactNode;
  comparison?: ReactNode;
  className?: string;
}

/** Headline figure above a chart: label, big value, delta chip, comparison. */
export function ChartMetric({ label, value, delta, deltaLabel, comparison, className }: ChartMetricProps) {
  const rounded = delta === null || delta === undefined ? null : Math.round(delta * 10) / 10;
  return (
    <div className={cx("flex min-w-0 flex-col gap-0.5", className)}>
      {label && <p className="text-body-medium text-text-secondary">{label}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-title-1-medium text-text-primary tabular-nums">{value}</p>
        {rounded !== null && (
          <Chip variant="bold" color={rounded > 0 ? "lime" : rounded < 0 ? "rose" : "neutral"}>
            <span className="inline-flex items-center gap-0.5">
              {rounded > 0 ? (
                <RiArrowUpLine className="size-3" aria-hidden />
              ) : rounded < 0 ? (
                <RiArrowDownLine className="size-3" aria-hidden />
              ) : null}
              {`${rounded > 0 ? "+" : ""}${rounded}%`}
            </span>
          </Chip>
        )}
        {deltaLabel}
      </div>
      {comparison && <p className="text-body-2-medium text-text-tertiary tabular-nums">{comparison}</p>}
    </div>
  );
}
