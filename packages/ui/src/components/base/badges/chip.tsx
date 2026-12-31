import type { HTMLAttributes, Ref } from "react";
import { cx } from "@workspace/ui/utils/cx";

/**
 * Compact status / delta / role label.
 *
 * Three emphasis levels share one colour map:
 *   bold    the default: tight vertical padding for inline status text
 *   subtle  roomier, for price and summary chips
 *   caption caption-sized, for role tags
 *
 * Colours are semantic status pairs, so the same chip follows light and dark.
 * `CHIP_COLORS` is exported because Tag Group reuses the same pairs.
 */

export type ChipVariant = "bold" | "subtle" | "caption";
export type ChipColor =
  | "orange"
  | "lime"
  | "rose"
  | "yellow"
  | "cyan"
  | "blue"
  | "purple"
  | "neutral"
  | "gray"
  | "soft";

export const CHIP_COLORS: Record<ChipColor, string> = {
  orange: "bg-status-orange-background text-status-orange-text",
  lime: "bg-status-lime-background text-status-lime-text",
  rose: "bg-status-rose-background text-status-rose-text",
  yellow: "bg-status-yellow-background text-status-yellow-text",
  cyan: "bg-status-cyan-background text-status-cyan-text",
  blue: "bg-status-blue-background text-status-blue-text",
  purple: "bg-status-purple-background text-status-purple-text",
  neutral: "bg-background-tertiary-default text-text-secondary",
  gray: "bg-background-secondary-default text-text-primary",
  soft: "bg-background-secondary-default text-text-secondary",
};

const variantClass: Record<ChipVariant, string> = {
  bold: "py-0.5 text-body-medium",
  subtle: "py-1 text-body-medium",
  caption: "py-1 text-caption-1-medium",
};

export interface ChipProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: ChipVariant;
  color?: ChipColor;
  ref?: Ref<HTMLSpanElement>;
}

export function Chip({ variant = "bold", color = "neutral", className, ref, ...props }: ChipProps) {
  return (
    <span
      ref={ref}
      className={cx(
        "inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-[999999px] px-1.5 transition-[padding,font-size] duration-200 ease",
        variantClass[variant],
        CHIP_COLORS[color],
        className,
      )}
      {...props}
    />
  );
}
