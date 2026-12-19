"use client";

import { useDirection } from "@workspace/ui/components/foundations/direction/direction";
import { Tooltip, TooltipTrigger } from "@workspace/ui/components/base/tooltip/tooltip";
import { Focusable } from "react-aria-components";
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
 * The sidebar's area tabs (BoardUI dashboard-sidebar pattern): a raised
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
              <Focusable>
                <button
                  type="button"
                  role="tab"
                  tabIndex={0}
                  aria-selected={isActive}
              aria-label={area.label}
              onClick={() => onPick(area.id)}
              className={cx(
                "flex size-9 cursor-pointer items-center justify-center rounded-2xl outline-none transition-colors duration-200 motion-reduce:transition-none",
                "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                isActive
                  ? "bg-foreground-full shadow-sm"
                  : "hover:bg-background-tertiary-hover/55",
              )}
            >
                <Icon
                  className={cx(
                    "size-5 shrink-0 transition-colors duration-150",
                    isActive
                      ? "text-foreground-icon-sidebar-tab"
                      : "text-foreground-icon-tertiary",
                  )}
                  aria-hidden
                />
                </button>
              </Focusable>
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
      className="relative flex w-full items-center gap-0.5 rounded-[18px] bg-background-tertiary-default p-0.5"
    >
      {areas.map((area) => {
        const Icon = area.icon;
        const isActive = area.id === areas[activeIndex].id;
        const button = (
          <button
            key={area.id}
            type="button"
            role="tab"
            tabIndex={0}
            aria-selected={isActive}
            aria-label={isActive ? undefined : area.label}
            onClick={() => onPick(area.id)}
            className={cx(
              "group flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-2xl outline-none",
              "transition-[flex-grow,background-color] duration-200 ease-out motion-reduce:transition-none",
              "focus-visible:ring-2 focus-visible:ring-border-focus-ring focus-visible:ring-inset",
              isActive
                ? "bg-foreground-full shadow-sm"
                : "hover:bg-background-tertiary-hover/55",
            )}
            style={{ flexGrow: isActive ? 1.6 : 1, flexShrink: 1, flexBasis: "0px" }}
          >
            <Icon
              className={cx(
                "size-5 shrink-0 transition-colors duration-150",
                isActive
                  ? "text-foreground-icon-sidebar-tab"
                  : "text-foreground-icon-tertiary group-hover:text-foreground-icon-secondary",
              )}
              aria-hidden
            />
            <span
              className={cx(
                "overflow-hidden whitespace-nowrap text-body-medium text-text-primary transition-[max-width,opacity] duration-200 ease-out motion-reduce:transition-none",
                isActive ? "max-w-32 opacity-100" : "max-w-0 opacity-0",
              )}
            >
              {area.label}
            </span>
          </button>
        );
        if (isActive) return button;
        return (
          <TooltipTrigger key={area.id}>
            <Focusable>{button}</Focusable>
            <Tooltip placement="bottom">{area.label}</Tooltip>
          </TooltipTrigger>
        );
      })}
    </div>
  );
}
