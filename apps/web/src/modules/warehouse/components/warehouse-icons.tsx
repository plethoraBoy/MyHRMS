"use client";

import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  ArrowUpRight01Icon,
  Bookmark01Icon,
  DroneIcon,
  MinusSignIcon,
  MoreHorizontalIcon,
  PlusSignIcon,
  Search01Icon,
  SlidersHorizontalIcon,
} from "@hugeicons/core-free-icons";

interface IconProps {
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}

/** Local Hugeicons adapters for glyphs the app-wide icon map does not expose. */
function localIcon(icon: IconSvgElement) {
  return function LocalIcon({ className, "aria-hidden": ariaHidden }: IconProps) {
    return (
      <HugeiconsIcon
        icon={icon}
        className={className}
        aria-hidden={ariaHidden}
        strokeWidth={1.7}
      />
    );
  };
}

export const RiSearchLine = localIcon(Search01Icon);
export const RiBookmarkLine = localIcon(Bookmark01Icon);
export const RiMoreLine = localIcon(MoreHorizontalIcon);
export const RiAddLine = localIcon(PlusSignIcon);
export const RiSubtractLine = localIcon(MinusSignIcon);
export const RiArrowUpRightLine = localIcon(ArrowUpRight01Icon);
export const RiSlidersLine = localIcon(SlidersHorizontalIcon);
export const RiDroneLine = localIcon(DroneIcon);
