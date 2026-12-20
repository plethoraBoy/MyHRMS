"use client";

import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { Meter as AriaMeter } from "react-aria-components";
import type { MeterProps as AriaMeterProps } from "react-aria-components";
import { Label } from "@workspace/ui/components/base/input/label";
import { ProgressTrack, type ProgressSize } from "@workspace/ui/components/base/progress/progress";
import { cx } from "@workspace/ui/utils/cx";

/**
 * A quantity within a known range: storage used, seats taken, password
 * strength. Unlike ProgressBar it describes a level rather than a task
 * moving toward done, and React Aria announces it as role="meter".
 *
 *   <Meter label="Storage" value={72} valueLabel="7.2 of 10 GB" />
 *   <Meter label="Seats" value={19} maxValue={20} tone="warning" />
 *
 * It reuses ProgressBar's rail and eased fill; `tone` recolours it from
 * semantic tokens so a meter can turn amber or red as it fills.
 *
 * `variant="dashes"` draws the level as upright pills instead of one bar and
 * reports the hovered pill through `onHoverValueChange` (in the meter's own
 * units, `null` on leave), so a reading beside it can follow the pointer.
 */

export type MeterTone = "accent" | "success" | "warning" | "error";
export type MeterVariant = "bar" | "dashes";

const toneClass: Record<MeterTone, string> = {
  accent: "text-accent-500",
  success: "text-notification-success-foreground",
  warning: "text-chart-8-active",
  error: "text-notification-error-foreground",
};

export interface MeterProps extends Omit<AriaMeterProps, "children" | "className"> {
  label?: ReactNode;
  /** Show the formatted value at the end of the label row. Default: with a label. */
  showValueLabel?: boolean;
  description?: ReactNode;
  tone?: MeterTone;
  /** One continuous bar (default), or a row of upright dashes. */
  variant?: MeterVariant;
  /** Bar thickness, or dash height, per size. */
  size?: ProgressSize;
  /** Dashes only: the level under the pointer, in the meter's units, or null. */
  onHoverValueChange?: (value: number | null) => void;
  className?: string;
}

const DASH = 4;
const DASH_GAP = 4;
const DASH_HEIGHT: Record<ProgressSize, number> = { sm: 12, md: 16, lg: 20 };

/** As many 4px pills as fit, spread edge to edge; the first `lit` ones fill. */
function DashTrack({
  percentage,
  size,
  onHoverLevelChange,
  className,
}: {
  percentage: number;
  size: ProgressSize;
  onHoverLevelChange?: (level: number | null) => void;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  const hovered = useRef<number | null>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const height = DASH_HEIGHT[size];
  const level = Math.min(100, Math.max(0, percentage));
  const count = width === null ? 0 : Math.max(1, Math.floor((width + DASH_GAP) / (DASH + DASH_GAP)));
  const pitch = width !== null && count > 1 ? (width - DASH) / (count - 1) : 0;
  const lit = level <= 0 ? 0 : level >= 100 ? count : Math.min(count - 1, Math.max(1, Math.round((level / 100) * count)));

  const levelAt = (index: number) =>
    index < lit ? ((index + 1) / lit) * level : level + ((index - lit + 1) / (count - lit)) * (100 - level);

  const report = (index: number | null) => {
    if (index === hovered.current) return;
    hovered.current = index;
    onHoverLevelChange?.(index === null ? null : levelAt(index));
  };

  const follow = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - box.left;
    if (count > 0) report(pitch > 0 ? Math.min(count - 1, Math.max(0, Math.round((x - DASH / 2) / pitch))) : 0);
  };

  return (
    <div
      ref={ref}
      aria-hidden
      className={cx("relative w-full overflow-hidden", className)}
      style={{ height }}
      onPointerMove={follow}
      onPointerLeave={() => report(null)}
      onPointerCancel={() => report(null)}
    >
      {width === null ? (
        <span className="absolute inset-0">
          <span className="absolute inset-0 bg-border-button-default [mask-image:repeating-linear-gradient(to_right,#000_0_4px,transparent_4px_8px)]" />
          <span
            className="absolute inset-0 bg-current [mask-image:repeating-linear-gradient(to_right,#000_0_4px,transparent_4px_8px)]"
            style={{ clipPath: `inset(0 ${100 - level}% 0 0)` }}
          />
        </span>
      ) : (
        Array.from({ length: count }, (_, index) => (
          <span
            key={index}
            className={cx(
              "absolute bottom-0 rounded-full transition-[scale,background-color] duration-200 ease-out",
              "hover:scale-y-125",
              index < lit ? "bg-current" : "bg-border-button-default",
            )}
            style={{ left: index * pitch, width: DASH, height }}
          />
        ))
      )}
    </div>
  );
}

export function Meter({
  label,
  showValueLabel,
  description,
  tone = "accent",
  variant = "bar",
  size = "md",
  onHoverValueChange,
  className,
  ...props
}: MeterProps) {
  const showValue = showValueLabel ?? label != null;
  const { minValue = 0, maxValue = 100 } = props;

  return (
    <AriaMeter {...props} className={cx("flex w-full flex-col gap-1.5", className)}>
      {({ percentage, valueText }) => (
        <>
          {label != null || showValue ? (
            <div className="flex items-baseline justify-between gap-3">
              {label != null ? <Label className="min-w-0 truncate">{label}</Label> : <span />}
              {showValue ? (
                <span className="shrink-0 text-body-medium tabular-nums text-text-secondary">{valueText}</span>
              ) : null}
            </div>
          ) : null}
          {variant === "dashes" ? (
            <DashTrack
              percentage={percentage}
              size={size}
              className={toneClass[tone]}
              onHoverLevelChange={
                onHoverValueChange &&
                ((level) => onHoverValueChange(level === null ? null : minValue + (level / 100) * (maxValue - minValue)))
              }
            />
          ) : (
            <ProgressTrack percentage={percentage} size={size} className={toneClass[tone]} />
          )}
          {description ? <span className="text-caption-1-medium text-text-secondary">{description}</span> : null}
        </>
      )}
    </AriaMeter>
  );
}
