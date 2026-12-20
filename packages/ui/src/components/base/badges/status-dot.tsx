import type { HTMLAttributes, Ref } from "react";
import { cx } from "@workspace/ui/utils/cx";

/**
 * 12px status mark: a 6px solid dot centred on a tinted halo. The halo carries
 * the tint in both themes and only the centre dot stays fully opaque in dark
 * mode.
 *
 * Pass `halo={false}` in dense rows (a table cell beside its label) where the
 * ring reads as a second mark.
 */

export type StatusDotColor = "green" | "yellow" | "indigo";

export interface StatusDotProps extends HTMLAttributes<HTMLSpanElement> {
  color?: StatusDotColor;
  halo?: boolean;
  ref?: Ref<HTMLSpanElement>;
}

const haloClass: Record<StatusDotColor, string> = {
  green: "bg-status-dot-green-halo",
  yellow: "bg-status-dot-yellow-halo",
  indigo: "bg-status-dot-indigo-halo",
};

const dotClass: Record<StatusDotColor, string> = {
  green: "bg-green-500",
  yellow: "bg-yellow-500",
  indigo: "bg-indigo-500",
};

export function StatusDot({ color = "green", halo = true, className, ref, ...props }: StatusDotProps) {
  if (!halo) {
    return (
      <span
        ref={ref}
        aria-hidden
        className={cx("inline-block size-1.5 shrink-0 rounded-full", dotClass[color], className)}
        {...props}
      />
    );
  }
  return (
    <span
      ref={ref}
      aria-hidden
      className={cx("inline-flex size-3 shrink-0 items-center justify-center rounded-full", haloClass[color], className)}
      {...props}
    >
      <span className={cx("size-1.5 rounded-full", dotClass[color])} />
    </span>
  );
}
