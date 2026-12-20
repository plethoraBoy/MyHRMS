import type { ReactNode } from "react";

import { cx } from "@workspace/ui/utils/cx";

export interface ChartTooltipEntry {
  name?: string | number;
  value?: number | string;
  color?: string;
  dataKey?: string | number;
  payload?: Record<string, unknown>;
}

export interface ChartTooltipProps {
  active?: boolean;
  payload?: ChartTooltipEntry[];
  label?: string | number;
  /** Custom value rendering; receives the numeric value when possible. */
  formatter?: (value: number, name: string, entry: ChartTooltipEntry) => ReactNode;
  labelFormatter?: (label: string | number) => ReactNode;
  hideLabel?: boolean;
  className?: string;
}

export function ChartTooltipRow({
  color,
  label,
  value,
}: {
  color?: string;
  label: ReactNode;
  value: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-6">
      <span className="flex min-w-0 items-center gap-1.5 text-text-secondary">
        {color && (
          <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden />
        )}
        <span className="truncate">{label}</span>
      </span>
      <span className="shrink-0 font-medium text-text-primary tabular-nums">{value}</span>
    </div>
  );
}

/**
 * Shared tooltip surface for Recharts. Charts pass it as `content`, so every
 * hover card in the system keeps the same spacing, type scale and color dots.
 */
export function ChartTooltip({
  active,
  payload,
  label,
  formatter,
  labelFormatter,
  hideLabel,
  className,
}: ChartTooltipProps) {
  if (!active || !payload?.length) return null;
  return (
    <div
      className={cx(
        "min-w-36 rounded-xl border border-border-button-default bg-background-primary-default px-3 py-2 shadow-lg",
        className,
      )}
    >
      {!hideLabel && label !== undefined && (
        <p className="mb-1 text-caption-1-semibold text-text-tertiary">
          {labelFormatter ? labelFormatter(label) : label}
        </p>
      )}
      <div className="flex flex-col gap-0.5 text-body-2-medium">
        {payload.map((entry, index) => {
          const name = String(entry.name ?? entry.dataKey ?? "");
          const numeric = typeof entry.value === "number" ? entry.value : Number(entry.value);
          return (
            <ChartTooltipRow
              key={`${name}-${index}`}
              color={entry.color}
              label={name}
              value={
                formatter && Number.isFinite(numeric)
                  ? formatter(numeric, name, entry)
                  : (entry.value ?? "—")
              }
            />
          );
        })}
      </div>
    </div>
  );
}
