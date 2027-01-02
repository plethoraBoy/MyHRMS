"use client";

import { forwardRef, type ComponentType, type SVGProps } from "react";
import {
  AddLinear,
  ExportLinear,
  BookmarkLinear,
  SearchNormal1Linear,
  MoreCircleLinear,
  MinusLinear,
  AirplaneLinear,
  SliderHorizontalLinear,
} from "mx-icons";

interface IconProps extends Omit<SVGProps<SVGSVGElement>, "ref" | "color" | "size"> {
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
  size?: number | string;
  color?: string;
}

type MxIconComponent = ComponentType<{
  size?: number | string;
  color?: string;
  className?: string;
} & Record<string, unknown>>;

function localIcon(Icon: MxIconComponent) {
  const Wrapped = forwardRef<SVGSVGElement, IconProps>(function Wrapped(
    { className, "aria-hidden": ariaHidden, size, color, style, ...rest },
    ref,
  ) {
    const resolvedColor = color ?? "currentColor";
    return (
      <Icon
        ref={ref as never}
        className={className}
        aria-hidden={ariaHidden}
        size={size}
        color={resolvedColor}
        style={color ? { color: resolvedColor, ...style } : (style ?? {})}
        {...rest}
      />
    );
  });
  return Wrapped;
}

export const RiSearchLine = localIcon(SearchNormal1Linear);
export const RiBookmarkLine = localIcon(BookmarkLinear);
export const RiMoreLine = localIcon(MoreCircleLinear);
export const RiAddLine = localIcon(AddLinear);
export const RiSubtractLine = localIcon(MinusLinear);
export const RiArrowUpRightLine = localIcon(ExportLinear);
export const RiSlidersLine = localIcon(SliderHorizontalLinear);
export const RiDroneLine = localIcon(AirplaneLinear);
