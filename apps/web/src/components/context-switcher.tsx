"use client";

import { useDirection } from "@workspace/ui/components/foundations/direction/direction";
import { Tooltip, TooltipTrigger } from "@workspace/ui/components/base/tooltip/tooltip";
import { motion, useReducedMotion } from "motion/react";
import type { ComponentType, KeyboardEvent as ReactKeyboardEvent } from "react";

import { cx } from "@workspace/ui/utils/cx";

type IconComponent = ComponentType<{
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}>;

export interface SidebarAreaOption {
  id: string;
  label: string;
  icon: IconComponent;
}

/**
 * The sidebar's area tabs (dashboard-sidebar pattern): a raised
 * thumb tab row at the top of the panel. The open area shows its icon and
 * label on the thumb; the others show their icon only. Picking a tab swaps
 * the nav rows below in place — it never navigates. In the collapsed rail
 * the tabs fold to a column of icon buttons with tooltips.
 */
export function ContextSwitcher({
  collapsed = false,
  areas,
  active,
  onPick,
}: {
  collapsed?: boolean;
  areas: SidebarAreaOption[];
  active?: string;
  onPick: (id: string) => void;
}) {
  const direction = useDirection();
  const reduceMotion = useReducedMotion();
  const thumbTransition = reduceMotion
    ? { duration: 0 }
    : { type: "spring" as const, stiffness: 520, damping: 40, mass: 0.9 };

  if (areas.length < 2) return null;

  const activeIndex = Math.max(
    0,
    areas.findIndex((area) => area.id === active),
  );

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    const forward = direction === "rtl" ? "ArrowLeft" : "ArrowRight";
    const back = forward === "ArrowRight" ? "ArrowLeft" : "ArrowRight";
    let next = -1;
    if (event.key === forward || event.key === "ArrowDown") {
      next = (activeIndex + 1) % areas.length;
    } else if (event.key === back || event.key === "ArrowUp") {
      next = (activeIndex - 1 + areas.length) % areas.length;
    } else if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = areas.length - 1;
    }
    if (next < 0) return;
    event.preventDefault();
    onPick(areas[next].id);
    event.currentTarget
      .querySelectorAll<HTMLElement>('[role="tab"]')
      [next]?.focus();
  };

  if (collapsed) {
    return (
      <div
        role="tablist"
        aria-label="Workspace"
        aria-orientation="vertical"
        onKeyDown={onKeyDown}
        className="flex flex-col items-center gap-1"
      >
        {areas.map((area) => {
          const Icon = area.icon;
          const isActive = area.id === areas[activeIndex].id;
          return (
            <TooltipTrigger key={area.id}>
              <button
                type="button"
                role="tab"
                tabIndex={0}
                aria-selected={isActive}
                aria-label={area.label}
                onClick={() => onPick(area.id)}
                className={cx(
                  "relative flex size-9 cursor-pointer items-center justify-center rounded-[9999px] outline-none transition-colors duration-200 motion-reduce:transition-none",
                  "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                  !isActive && "hover:bg-background-tertiary-hover/55",
                )}
              >
                {isActive && (
                  <motion.span
                    layoutId="context-switcher-thumb-vertical"
                    transition={thumbTransition}
                    className="absolute inset-0 rounded-[9999px] bg-text-primary shadow-sm"
                  />
                )}
                <Icon
                  className={cx(
                    "relative z-10 size-5 shrink-0 transition-colors duration-150",
                    isActive
                      ? "text-background-primary-default"
                      : "text-foreground-icon-tertiary",
                  )}
                  aria-hidden
                />
              </button>
              <Tooltip placement="right">{area.label}</Tooltip>
            </TooltipTrigger>
          );
        })}
      </div>
    );
  }

  return (
    <div
      role="tablist"
      aria-label="Workspace"
      aria-orientation="horizontal"
      onKeyDown={onKeyDown}
      className="relative flex w-full items-stretch gap-1 rounded-[9999px] bg-background-tertiary-default p-1"
    >
      {areas.map((area) => {
        const Icon = area.icon;
        const isActive = area.id === areas[activeIndex].id;
        return (
          <TooltipTrigger key={area.id}>
            <button
              type="button"
              role="tab"
              tabIndex={0}
              aria-selected={isActive}
              aria-label={area.label}
              onClick={() => onPick(area.id)}
              className={cx(
                "group relative flex h-9 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[9999px] px-2 outline-none",
                "transition-colors duration-200 ease-out motion-reduce:transition-none",
                "focus-visible:ring-2 focus-visible:ring-border-focus-ring focus-visible:ring-inset",
                !isActive && "hover:bg-background-tertiary-hover/55",
              )}
            >
              {isActive && (
                <motion.span
                  layoutId="context-switcher-thumb-horizontal"
                  transition={thumbTransition}
                  className="absolute inset-0 rounded-[9999px] bg-text-primary shadow-sm"
                />
              )}
              <Icon
                className={cx(
                  "relative z-10 size-5 shrink-0 transition-colors duration-150",
                  isActive
                    ? "text-background-primary-default"
                    : "text-foreground-icon-tertiary group-hover:text-foreground-icon-secondary",
                )}
                aria-hidden
              />
              <span className="sr-only">{area.label}</span>
            </button>
            <Tooltip placement="bottom">{area.label}</Tooltip>
          </TooltipTrigger>
        );
      })}
    </div>
  );
}
