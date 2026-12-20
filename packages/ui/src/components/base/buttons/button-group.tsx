import type { ButtonHTMLAttributes, ComponentType, ReactNode, Ref } from "react";
import { cx } from "@workspace/ui/utils/cx";
import { directionalIconClass } from "@workspace/ui/utils/directional-icon";

/**
 * A row of secondary-style buttons fused into one control: shared container,
 * hairline dividers between items, only the outer corners rounded. The
 * classic toolbar / filter pattern ("Left | Center | Right").
 *
 * Items may be text, icon + text, or icon-only. `selected` keeps the hover fill
 * and sets aria-pressed, so the same primitive serves single-select toolsets
 * and plain action rows. For a switcher with an animated thumb, use
 * SegmentedControl instead.
 */

type ButtonGroupSize = "medium" | "small";

type IconComponent = ComponentType<{
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}>;

export interface ButtonGroupProps {
  size?: ButtonGroupSize;
  children: ReactNode;
  className?: string;
  "aria-label"?: string;
  ref?: Ref<HTMLDivElement>;
}

export function ButtonGroup({ size = "medium", children, className, ref, ...props }: ButtonGroupProps) {
  return (
    <div
      ref={ref}
      role="group"
      data-size={size}
      className={cx(
        "isolate inline-flex items-stretch divide-x divide-border-button-default overflow-hidden rounded-2lg border border-border-button-group bg-background-primary-default shadow-xs",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export interface ButtonGroupItemProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  size?: ButtonGroupSize;
  /** Highlights the item like hover; sets aria-pressed. */
  selected?: boolean;
  iconOnly?: boolean;
  leadingIcon?: IconComponent;
  trailingIcon?: IconComponent;
  children?: ReactNode;
  ref?: Ref<HTMLButtonElement>;
}

export function ButtonGroupItem({
  size = "medium",
  selected = false,
  iconOnly = false,
  leadingIcon: Leading,
  trailingIcon: Trailing,
  children,
  className,
  type = "button",
  ref,
  ...props
}: ButtonGroupItemProps) {
  return (
    <button
      ref={ref}
      type={type}
      aria-pressed={selected || undefined}
      className={cx(
        "inline-flex cursor-pointer select-none items-center justify-center gap-1 whitespace-nowrap font-sans",
        "bg-background-primary-default text-text-primary",
        "transition-[background-color,color] duration-150 ease",
        "outline-none focus-visible:relative focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-focus-ring",
        "hover:bg-background-primary-hover active:bg-background-primary-active",
        "disabled:cursor-not-allowed disabled:bg-background-primary-disabled disabled:text-text-tertiary",
        size === "medium" ? "h-[34px] px-3 text-body-medium" : "h-[30px] px-2.5 text-body-medium",
        iconOnly && (size === "medium" ? "w-[34px] px-0" : "w-[30px] px-0"),
        selected && "bg-background-primary-hover",
        className,
      )}
      {...props}
    >
      {Leading ? (
        <Leading className={cx(size === "medium" ? "size-5" : "size-[18px]", "shrink-0", directionalIconClass(Leading))} aria-hidden />
      ) : null}
      {!iconOnly && children !== undefined && children !== null && <span>{children}</span>}
      {!iconOnly && Trailing ? (
        <Trailing className={cx(size === "medium" ? "size-5" : "size-[18px]", "shrink-0", directionalIconClass(Trailing))} aria-hidden />
      ) : null}
    </button>
  );
}
