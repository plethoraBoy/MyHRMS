"use client";

import type { ComponentProps, ReactNode } from "react";
import {
  OverlayArrow as AriaOverlayArrow,
  Tooltip as AriaTooltip,
  TooltipTrigger as AriaTooltipTrigger,
} from "react-aria-components";
import type { TooltipProps as AriaTooltipProps } from "react-aria-components";
import { cx } from "@workspace/ui/utils/cx";
import { useDirection } from "@workspace/ui/components/foundations/direction/direction";

/**
 * Light-surface tooltip matching the card/menu family: white surface, hairline
 * border, dropdown shadow, primary text.
 *
 *   sm  px-2.5 py-1.5, caption 1     (default)
 *   md  px-3 py-2, body 1, radius 10
 *
 * Behaviour (hover + focus open, Escape closes, collision flipping,
 * aria-describedby on the trigger) comes from React Aria; this only dresses
 * the surface. The trigger's single child must be focusable.
 *
 *   <TooltipTrigger>
 *     <Button>Hover me</Button>
 *     <Tooltip>Helpful copy</Tooltip>
 *   </TooltipTrigger>
 *
 * The surface is non-interactive on purpose: moving off the trigger can never
 * leave it stuck open, and its copy can't be selected by accident.
 */

export type TooltipSize = "sm" | "md";

const sizeClass: Record<TooltipSize, string> = {
  sm: "px-2.5 py-1.5 text-caption-1-medium",
  md: "px-3 py-2 text-body-medium rounded-2lg",
};

/**
 * One caret per placement instead of one path rotated with CSS. Rotating a
 * non-square SVG changes its visual footprint but not its layout box, so the
 * arrow would leave a real gap on left/right. Each entry's width/height match
 * its true footprint; each path is left open on the edge touching the body so
 * only the outer edges get a stroke, and the shadow falls past the tip.
 */
export const TOOLTIP_CARETS = {
  top: { width: 12, height: 7, path: "M0 0 L6 6 L12 0", shadow: "0 1.5px 1px" },
  bottom: { width: 12, height: 7, path: "M0 7 L6 1 L12 7", shadow: "0 -1.5px 1px" },
  left: { width: 7, height: 12, path: "M0 0 L6 6 L0 12", shadow: "0 1.5px 1px" },
  right: { width: 7, height: 12, path: "M7 0 L1 6 L7 12", shadow: "0 1.5px 1px" },
} as const;

export interface TooltipProps extends Omit<AriaTooltipProps, "children"> {
  children?: ReactNode;
  /** `sm` → caption 1, `md` → body 1. Default `sm`. */
  size?: TooltipSize;
  /** Show the caret pointing at the trigger. Default true. */
  showArrow?: boolean;
}

export function Tooltip({ children, className, size = "sm", showArrow = true, offset = 10, ...props }: TooltipProps) {
  const direction = useDirection();
  return (
    <AriaTooltip
      dir={direction}
      offset={offset}
      {...props}
      className={(state) =>
        cx(
          "pointer-events-none z-120 max-w-[240px] select-none rounded-full border border-border-button-default bg-background-primary-default text-text-primary shadow-dropdown",
          sizeClass[size],
          // React Aria stamps data-entering on mount, then removes it so the
          // base classes transition in; data-exiting holds it mounted while the
          // same transition plays in reverse.
          "transition-[opacity,scale] duration-200 ease-out",
          "data-[entering]:scale-90 data-[entering]:opacity-0",
          "data-[exiting]:scale-90 data-[exiting]:opacity-0",
          typeof className === "function" ? className(state) : className,
        )
      }
    >
      {showArrow && (
        <AriaOverlayArrow>
          {({ placement }) => {
            const caret = TOOLTIP_CARETS[placement as keyof typeof TOOLTIP_CARETS] ?? TOOLTIP_CARETS.top;
            return (
              <svg
                width={caret.width}
                height={caret.height}
                viewBox={`0 0 ${caret.width} ${caret.height}`}
                className="block overflow-visible fill-background-primary-default stroke-border-button-default"
                style={{ filter: `drop-shadow(${caret.shadow} rgb(0 0 0 / 0.05))` }}
              >
                <path d={caret.path} />
              </svg>
            );
          }}
        </AriaOverlayArrow>
      )}
      {children}
    </AriaTooltip>
  );
}

export type TooltipTriggerProps = ComponentProps<typeof AriaTooltipTrigger>;

export function TooltipTrigger({ delay = 0, closeDelay = 0, ...props }: TooltipTriggerProps) {
  return <AriaTooltipTrigger delay={delay} closeDelay={closeDelay} {...props} />;
}
