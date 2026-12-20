import type {
  AnchorHTMLAttributes,
  ButtonHTMLAttributes,
  ComponentType,
  Ref,
} from "react";
import { cx } from "@workspace/ui/utils/cx";
import { directionalIconClass } from "@workspace/ui/utils/directional-icon";

/**
 * Square icon-only button for dense rows and toolbars. Unlike Button, it keeps
 * the same 10px radius at both sizes:
 *
 *            container   icon
 *   medium   36 x 36     20
 *   small    32 x 32     16
 *
 * One surface: white fill, hairline border, xs shadow, with the secondary
 * button's hover, active and disabled states.
 */

type IconButtonSize = "medium" | "small";

type IconComponent = ComponentType<{
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}>;

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  icon: IconComponent;
  size?: IconButtonSize;
  /** Accessible name - required, there is no visible label. */
  "aria-label": string;
  ref?: Ref<HTMLButtonElement>;
}

export interface IconLinkButtonProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "children"> {
  icon: IconComponent;
  size?: IconButtonSize;
  /** Accessible name - required, there is no visible label. */
  "aria-label": string;
  ref?: Ref<HTMLAnchorElement>;
}

const base = [
  "relative inline-flex shrink-0 items-center justify-center overflow-visible rounded-2lg",
  "bg-background-primary-default text-foreground-icon-primary",
  "border border-border-button-default shadow-xs",
  "select-none cursor-pointer",
  "transition-[background-color,border-color,box-shadow,color] duration-150 ease",
  "outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-border-focus-ring",
  "hover:bg-background-primary-hover hover:border-border-button-hover",
  "active:bg-background-primary-active active:border-border-button-active",
  "disabled:cursor-not-allowed disabled:bg-background-primary-disabled disabled:border-border-button-default disabled:text-icon-button-disabled-foreground disabled:opacity-60 disabled:shadow-none",
].join(" ");

const sizeMap: Record<IconButtonSize, string> = {
  medium: "size-9",
  small: "size-8",
};

const iconMap: Record<IconButtonSize, string> = {
  medium: "size-5 shrink-0",
  small: "size-4 shrink-0",
};

export function IconButton({ icon: Icon, size = "medium", className, type = "button", ref, ...props }: IconButtonProps) {
  return (
    <button ref={ref} type={type} className={cx(base, sizeMap[size], className)} {...props}>
      <Icon className={cx(iconMap[size], directionalIconClass(Icon))} aria-hidden />
    </button>
  );
}

/** Anchor counterpart for navigational icon actions. */
export function IconLinkButton({ icon: Icon, size = "medium", className, ref, ...props }: IconLinkButtonProps) {
  return (
    <a ref={ref} className={cx(base, sizeMap[size], className)} {...props}>
      <Icon className={cx(iconMap[size], directionalIconClass(Icon))} aria-hidden />
    </a>
  );
}
