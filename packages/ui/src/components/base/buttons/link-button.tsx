import type {
  AnchorHTMLAttributes,
  ButtonHTMLAttributes,
  ComponentType,
  ReactNode,
  Ref,
} from "react";
import { cx } from "@workspace/ui/utils/cx";
import { directionalIconClass } from "@workspace/ui/utils/directional-icon";

/**
 * Inline text action styled as a link: no fill, no border, just the label
 * (with optional icons), underlined on hover.
 *
 *   Variant = primary (accent text) | secondary (secondary text)
 *   Size    = medium | small (body 1) | xs (caption 1 semibold)
 *
 * Renders an <a> when `href` is given and a <button> otherwise, so the same
 * action can sit in copy ("Learn more") or trigger a handler. Icons are
 * component references, rendered and sized by the component.
 */

type LinkButtonVariant = "primary" | "secondary";
type LinkButtonSize = "medium" | "small" | "xs";

type IconComponent = ComponentType<{
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}>;

interface LinkButtonBaseProps {
  variant?: LinkButtonVariant;
  size?: LinkButtonSize;
  leadingIcon?: IconComponent;
  trailingIcon?: IconComponent;
  children?: ReactNode;
  className?: string;
  disabled?: boolean;
}

export interface LinkButtonAnchorProps
  extends LinkButtonBaseProps,
    Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "children" | "className"> {
  href: string;
  ref?: Ref<HTMLAnchorElement>;
}

export interface LinkButtonButtonProps
  extends LinkButtonBaseProps,
    Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "className"> {
  href?: undefined;
  ref?: Ref<HTMLButtonElement>;
}

export type LinkButtonProps = LinkButtonAnchorProps | LinkButtonButtonProps;

const base = [
  "inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-sm",
  "font-sans select-none cursor-pointer underline-offset-3 hover:underline",
  "transition-colors duration-150 ease",
  "outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-border-focus-ring",
  "disabled:cursor-not-allowed disabled:no-underline aria-disabled:cursor-not-allowed aria-disabled:no-underline",
].join(" ");

const sizeMap: Record<LinkButtonSize, string> = {
  medium: "text-body-medium",
  small: "text-body-medium",
  xs: "text-caption-1-semibold",
};

const iconMap: Record<LinkButtonSize, string> = {
  medium: "size-5 shrink-0",
  small: "size-[18px] shrink-0",
  xs: "size-3.5 shrink-0",
};

const variantMap: Record<LinkButtonVariant, string> = {
  // Hover keeps the resting colour: the underline is the hover cue, only the
  // press darkens.
  primary: "text-text-accent active:text-text-accent disabled:text-text-tertiary aria-disabled:text-text-tertiary",
  secondary: "text-text-secondary active:text-text-primary disabled:text-text-tertiary aria-disabled:text-text-tertiary",
};

export function LinkButton({
  variant = "primary",
  size = "medium",
  leadingIcon: Leading,
  trailingIcon: Trailing,
  children,
  className,
  disabled = false,
  ...props
}: LinkButtonProps) {
  const classes = cx(base, sizeMap[size], variantMap[variant], className);
  const content = (
    <>
      {Leading ? <Leading className={cx(iconMap[size], directionalIconClass(Leading))} aria-hidden /> : null}
      {children !== undefined && children !== null && <span>{children}</span>}
      {Trailing ? <Trailing className={cx(iconMap[size], directionalIconClass(Trailing))} aria-hidden /> : null}
    </>
  );

  if (props.href !== undefined) {
    const { ref, href, ...anchorProps } = props as LinkButtonAnchorProps;
    return (
      <a
        ref={ref}
        href={disabled ? undefined : href}
        aria-disabled={disabled || undefined}
        className={classes}
        {...anchorProps}
      >
        {content}
      </a>
    );
  }

  const { ref, type = "button", ...buttonProps } = props as LinkButtonButtonProps;
  return (
    <button ref={ref} type={type} disabled={disabled} className={classes} {...buttonProps}>
      {content}
    </button>
  );
}

/** Style maps, exported for composition. */
export const linkButtonStyles = { base, size: sizeMap, icon: iconMap, variant: variantMap };
