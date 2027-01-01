"use client";

import { useId, useState } from "react";
import type { ReactNode, MouseEvent, FocusEvent } from "react";
import { createPortal } from "react-dom";

import { cx } from "@workspace/ui/utils/cx";

export interface SidebarTooltipProps {
  /** Text shown in the tooltip (menu name). */
  label: ReactNode;
  /** The trigger element (icon link/button). */
  children: ReactNode;
  /** Show tooltip only when sidebar is collapsed. */
  enabled?: boolean;
  placement?: "right" | "top" | "bottom" | "left";
}

/**
 * Tooltip for collapsed sidebar icon items.
 * Shows the menu name on hover/focus to the right of the sidebar.
 * Uses a fixed-position portal so it is never clipped by sidebar overflow.
 */
export function SidebarTooltip({
  label,
  children,
  enabled = true,
  placement = "right",
}: SidebarTooltipProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  if (!enabled) return <>{children}</>;

  const show = (event: MouseEvent<HTMLElement> | FocusEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const gap = 10;
    if (placement === "right") {
      setPos({ top: rect.top + rect.height / 2, left: rect.right + gap });
    } else if (placement === "left") {
      setPos({ top: rect.top + rect.height / 2, left: rect.left - gap });
    } else if (placement === "bottom") {
      setPos({ top: rect.bottom + gap, left: rect.left + rect.width / 2 });
    } else {
      setPos({ top: rect.top - gap, left: rect.left + rect.width / 2 });
    }
    setOpen(true);
  };

  const hide = () => setOpen(false);

  const transform =
    placement === "right"
      ? "translateY(-50%)"
      : placement === "left"
        ? "translate(-100%, -50%)"
        : placement === "bottom"
          ? "translateX(-50%)"
          : "translate(-50%, -100%)";

  return (
    <>
      <span
        className="inline-flex"
        aria-describedby={open ? id : undefined}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
      >
        {children}
      </span>
      {open && pos && typeof document !== "undefined"
        ? createPortal(
            <span
              id={id}
              role="tooltip"
              style={{ top: pos.top, left: pos.left, transform }}
              className={cx(
                "pointer-events-none fixed z-[200] max-w-[240px] select-none whitespace-nowrap rounded-full border border-border-button-default bg-background-primary-default px-3 py-1.5 text-caption-1-medium text-text-primary shadow-dropdown",
              )}
            >
              {label}
            </span>,
            document.body,
          )
        : null}
    </>
  );
}
