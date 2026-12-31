"use client";

import { useDirection } from "@workspace/ui/components/foundations/direction/direction";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ComponentType, HTMLAttributes, ReactNode, Ref } from "react";
import { cx } from "@workspace/ui/utils/cx";

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

/**
 * Fully-rounded pill switcher in two styles:
 *
 *   blue   selected surface is the semantic blue pill, label and icon accent
 *   gray   quieter: selected surface is the tertiary background, label primary
 *
 * Idle pills are secondary text with a hover wash. `PillTabList` owns the
 * animated selection background (measured from the DOM, so it slides and
 * resizes); `PillTab` stays a plain button because these switchers drive local
 * view state rather than routed tab panels.
 */

type IconComponent = ComponentType<{
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}>;

export type PillTabVariant = "blue" | "gray";

const radius: Record<PillTabVariant, string> = {
  blue: "rounded-full",
  gray: "rounded-2lg",
};

const thumb: Record<PillTabVariant, string> = {
  blue: "bg-pill-tab-blue-selected-background",
  gray: "bg-background-tertiary-default",
};

const hover: Record<PillTabVariant, string> = {
  blue: "bg-pill-tab-blue-hover-background",
  gray: "bg-background-primary-hover",
};

const selectedIcon: Record<PillTabVariant, string> = {
  blue: "text-text-accent",
  gray: "text-foreground-icon-primary",
};

const selectedLabel: Record<PillTabVariant, string> = {
  blue: "text-text-accent",
  gray: "text-text-primary",
};

type Thumb = {
  left: number;
  top: number;
  width: number;
  height: number;
  variant: PillTabVariant;
};

export interface PillTabListProps extends HTMLAttributes<HTMLDivElement> {
  ref?: Ref<HTMLDivElement>;
}

export function PillTabList({ children, className, ref, ...props }: PillTabListProps) {
  const direction = useDirection();
  const innerRef = useRef<HTMLDivElement>(null);
  const [activeThumb, setActiveThumb] = useState<Thumb | null>(null);

  useIsomorphicLayoutEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    const measure = () => {
      const selected = el.querySelector<HTMLElement>("[data-pill-selected]");
      if (!selected) return;
      setActiveThumb({
        left: selected.offsetLeft,
        top: selected.offsetTop,
        width: selected.offsetWidth,
        height: selected.offsetHeight,
        variant: selected.dataset.pillVariant === "gray" ? "gray" : "blue",
      });
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(el);
    const observeTabs = () => el.querySelectorAll("button").forEach((tab) => resize.observe(tab));
    observeTabs();
    const mutation = new MutationObserver(() => {
      observeTabs();
      measure();
    });
    mutation.observe(el, {
      attributes: true,
      childList: true,
      characterData: true,
      subtree: true,
      attributeFilter: ["data-pill-selected"],
    });
    return () => {
      mutation.disconnect();
      resize.disconnect();
    };
  }, [direction]);

  const setRefs = (node: HTMLDivElement | null) => {
    innerRef.current = node;
    if (typeof ref === "function") ref(node);
    else if (ref) (ref as { current: HTMLDivElement | null }).current = node;
  };

  return (
    <div ref={setRefs} role="group" className={cx("relative inline-flex items-center gap-1", className)} {...props}>
      {activeThumb && (
        <span
          aria-hidden
          className={cx(
            "pointer-events-none absolute left-0 top-0",
            "transition-[transform,width,height] duration-300",
            "[transition-timing-function:cubic-bezier(0.34,1.2,0.64,1)]",
            radius[activeThumb.variant],
            thumb[activeThumb.variant],
          )}
          style={{
            transform: `translate(${activeThumb.left}px, ${activeThumb.top}px)`,
            width: activeThumb.width,
            height: activeThumb.height,
          }}
        />
      )}
      {children}
    </div>
  );
}

export function PillTab({
  variant = "blue",
  icon: Icon,
  isSelected,
  onSelect,
  children,
  className,
}: {
  variant?: PillTabVariant;
  icon?: IconComponent;
  isSelected: boolean;
  onSelect: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={isSelected}
      data-pill-selected={isSelected ? "" : undefined}
      data-pill-variant={variant}
      onClick={onSelect}
      className={cx(
        "group relative z-10 flex shrink-0 cursor-pointer items-center gap-1 px-2 py-[5px]",
        radius[variant],
        "outline-none transition-colors duration-150 ease",
        "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
        className,
      )}
    >
      <span
        aria-hidden
        className={cx(
          "pointer-events-none absolute inset-0 opacity-0",
          "transition-opacity duration-200 ease-out",
          radius[variant],
          hover[variant],
          !isSelected && "group-hover:opacity-100",
        )}
      />
      {Icon && (
        <Icon
          className={cx(
            "relative z-10 size-5 shrink-0",
            isSelected ? selectedIcon[variant] : "text-foreground-icon-secondary",
          )}
          aria-hidden
        />
      )}
      <span
        className={cx(
          "relative z-10 text-body-medium whitespace-nowrap",
          isSelected ? selectedLabel[variant] : "text-text-secondary",
        )}
      >
        {children}
      </span>
    </button>
  );
}
