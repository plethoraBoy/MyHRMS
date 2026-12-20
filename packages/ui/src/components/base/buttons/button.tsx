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
 * The system's action primitive.
 *
 * Four intents (primary, secondary, ghost, danger) across three sizes
 * (medium 36px, small 32px, xs 24px). Icons are passed as component
 * references through `leadingIcon` / `trailingIcon` so the button owns their
 * size and spacing; `iconOnly` collapses the label for a square target.
 *
 *   <Button variant="secondary" leadingIcon={RiAddLine}>New hire</Button>
 *   <Button iconOnly leadingIcon={RiAddLine} aria-label="Add" />
 *
 * `ButtonLink` renders the same surface as an anchor for navigation.
 */

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "medium" | "small" | "xs";

type IconComponent = ComponentType<{
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}>;

interface ButtonLookProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  iconOnly?: boolean;
  leadingIcon?: IconComponent;
  trailingIcon?: IconComponent;
  children?: ReactNode;
}

export interface ButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children">,
    ButtonLookProps {
  ref?: Ref<HTMLButtonElement>;
}

export interface ButtonLinkProps
  extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "children">,
    ButtonLookProps {
  ref?: Ref<HTMLAnchorElement>;
}

const base = [
  "inline-flex items-center justify-center gap-0.5 overflow-hidden whitespace-nowrap",
  "font-sans select-none cursor-pointer button-press-motion",
  "outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-border-focus-ring",
  "disabled:cursor-not-allowed aria-disabled:cursor-not-allowed",
].join(" ");

const size = {
  medium: "h-9 rounded-full p-2 text-body-medium",
  small: "h-8 rounded-full px-3 py-1.5 text-body-medium",
  xs: "h-6 rounded-full px-2 text-caption-1-semibold",
};

const iconOnlySize = {
  medium: "rounded-full",
  small: "size-8 rounded-full p-0",
  xs: "size-6 rounded-full p-0",
};

const icon = {
  medium: "size-5 shrink-0",
  small: "size-[18px] shrink-0",
  xs: "size-3.5 shrink-0",
};

const label = {
  medium: "inline-flex shrink-0 items-center justify-center px-1",
  small: "inline-flex shrink-0 items-center justify-center px-0.5",
  xs: "inline-flex shrink-0 items-center justify-center px-0.5",
};

const variant = {
  primary: [
    "bg-button-primary text-text-white shadow-xs",
    "disabled:text-button-primary-disabled-foreground disabled:shadow-none",
    "aria-disabled:text-button-primary-disabled-foreground aria-disabled:shadow-none",
  ].join(" "),
  secondary: [
    "bg-background-primary-default text-text-primary border border-border-button-default shadow-xs",
    "hover:bg-background-primary-hover hover:border-border-button-hover",
    "active:bg-background-primary-active active:border-border-button-active",
    "disabled:bg-background-primary-disabled disabled:border-border-button-default disabled:text-text-tertiary disabled:shadow-none",
    "aria-disabled:bg-background-primary-disabled aria-disabled:border-border-button-default aria-disabled:text-text-tertiary aria-disabled:shadow-none",
  ].join(" "),
  ghost: [
    "bg-button-ghost-background text-button-ghost-foreground",
    "hover:bg-button-ghost-hover active:bg-button-ghost-active",
    "disabled:bg-button-ghost-disabled disabled:text-button-ghost-disabled-foreground disabled:shadow-none",
    "aria-disabled:bg-button-ghost-disabled aria-disabled:text-button-ghost-disabled-foreground aria-disabled:shadow-none",
  ].join(" "),
  danger: [
    "bg-button-danger text-text-white shadow-xs",
    "disabled:text-foreground-disabled-danger disabled:shadow-none",
    "aria-disabled:text-foreground-disabled-danger aria-disabled:shadow-none",
  ].join(" "),
};

function content(
  sizeKey: ButtonSize,
  iconOnly: boolean,
  Leading: IconComponent | undefined,
  Trailing: IconComponent | undefined,
  children: ReactNode,
) {
  const hasLabel = !iconOnly && children !== undefined && children !== null;
  return (
    <>
      {Leading ? (
        <Leading className={cx(icon[sizeKey], directionalIconClass(Leading))} aria-hidden />
      ) : null}
      {hasLabel && <span className={label[sizeKey]}>{children}</span>}
      {!iconOnly && Trailing ? (
        <Trailing className={cx(icon[sizeKey], directionalIconClass(Trailing))} aria-hidden />
      ) : null}
    </>
  );
}

export function Button({
  variant: intent = "primary",
  size: sizeKey = "medium",
  iconOnly = false,
  leadingIcon,
  trailingIcon,
  children,
  className,
  type = "button",
  ref,
  ...props
}: ButtonProps) {
  return (
    <button
      ref={ref}
      type={type}
      className={cx(base, size[sizeKey], variant[intent], iconOnly && iconOnlySize[sizeKey], className)}
      {...props}
    >
      {content(sizeKey, iconOnly, leadingIcon, trailingIcon, children)}
    </button>
  );
}

/** Anchor counterpart to Button, for navigational actions. */
export function ButtonLink({
  variant: intent = "primary",
  size: sizeKey = "medium",
  iconOnly = false,
  leadingIcon,
  trailingIcon,
  children,
  className,
  ref,
  ...props
}: ButtonLinkProps) {
  return (
    <a
      ref={ref}
      className={cx(base, size[sizeKey], variant[intent], iconOnly && iconOnlySize[sizeKey], className)}
      {...props}
    >
      {content(sizeKey, iconOnly, leadingIcon, trailingIcon, children)}
    </a>
  );
}

/** Style maps, exported for composition (e.g. a Next.js Link styled as a button). */
export const buttonStyles = { base, size, iconOnlySize, icon, label, variant };
