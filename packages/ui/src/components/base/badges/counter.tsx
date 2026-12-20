import type { HTMLAttributes, Ref } from "react";
import { cx } from "@workspace/ui/utils/cx";

/**
 * Small numeric pill for nav counts and unread totals.
 *
 * `primary` sits on a selected surface (deep accent fill, white text);
 * `neutral` is the quiet default on ordinary surfaces. Tabular figures keep
 * counts from jittering as they change.
 */

export type CounterColor = "primary" | "neutral";

export interface CounterProps extends HTMLAttributes<HTMLSpanElement> {
  color?: CounterColor;
  ref?: Ref<HTMLSpanElement>;
}

const colorClass: Record<CounterColor, string> = {
  primary: "bg-accent-800 text-white",
  neutral: "bg-badge-neutral-background text-text-secondary",
};

export function Counter({ color = "neutral", className, ref, ...props }: CounterProps) {
  return (
    <span
      ref={ref}
      className={cx(
        "inline-flex min-w-5 items-center justify-center rounded-md px-1 py-px text-caption-1-semibold tabular-nums tracking-normal whitespace-nowrap",
        colorClass[color],
        className,
      )}
      {...props}
    />
  );
}
