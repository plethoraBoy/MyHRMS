import type { HTMLAttributes, ReactNode, Ref } from "react";
import { cx } from "@workspace/ui/utils/cx";

export type DividerVariant = "single" | "double" | "fill";
export type DividerAlign = "start" | "center" | "end";

export interface DividerProps extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  /** One hairline, two framing hairlines, or a soft filled strip. */
  variant?: DividerVariant;
  /** Positions the content while the remaining line stays flexible. */
  align?: DividerAlign;
  /** Text, a button, or any compact control placed in the divider. */
  children?: ReactNode;
  /** Extra classes for the content wrapper. */
  contentClassName?: string;
  ref?: Ref<HTMLDivElement>;
}

const line = "h-px min-w-0 flex-1 bg-separator-border";

const withContent: Record<DividerVariant, string> = {
  single: "flex items-center gap-3",
  double: "flex items-center border-y border-separator-border py-2.5",
  fill: "flex items-center rounded-2lg bg-background-secondary-default px-4 py-2.5",
};

const empty: Record<DividerVariant, string> = {
  single: "h-px bg-separator-border",
  double: "h-2 border-y border-separator-border",
  fill: "h-2 rounded-full bg-background-secondary-default",
};

const alignClass: Record<DividerAlign, string> = {
  start: "justify-start",
  center: "justify-center",
  end: "justify-end",
};

/**
 * Horizontal content divider in three treatments: `single` places content in
 * one continuous hairline, `double` frames it with a line above and below,
 * and `fill` sets it on the secondary surface. Children stay composable, so
 * labels, buttons and small controls share the same primitive.
 */
export function Divider({
  variant = "single",
  align = "center",
  children,
  contentClassName,
  className,
  ref,
  ...props
}: DividerProps) {
  const hasContent = children !== undefined && children !== null;

  if (!hasContent) {
    return (
      <div
        ref={ref}
        role="separator"
        aria-orientation="horizontal"
        data-variant={variant}
        className={cx("w-full", empty[variant], className)}
        {...props}
      />
    );
  }

  return (
    <div
      ref={ref}
      data-variant={variant}
      data-align={align}
      className={cx("w-full", withContent[variant], alignClass[align], className)}
      {...props}
    >
      {variant === "single" && align !== "start" ? <span aria-hidden className={line} /> : null}
      <div className={cx("shrink-0 text-body-medium text-text-secondary", contentClassName)}>{children}</div>
      {variant === "single" && align !== "end" ? <span aria-hidden className={line} /> : null}
    </div>
  );
}
