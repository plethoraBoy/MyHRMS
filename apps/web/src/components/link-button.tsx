"use client";

import Link from "next/link";
import type { ComponentType, MouseEventHandler, ReactNode } from "react";

import { buttonStyles } from "@workspace/ui/components/base/buttons/button";
import { cx } from "@workspace/ui/utils/cx";

type Variant = keyof typeof buttonStyles.variant;
type Size = keyof typeof buttonStyles.size;

type IconComponent = ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;

/**
 * Next.js navigation with the design system's exact button styling.
 * A plain ButtonLink (<a>) would drop client-side routing, and nesting a
 * Button inside a Link would produce invalid interactive markup.
 */
export function LinkButton({
  href,
  variant = "secondary",
  size = "small",
  leadingIcon: Icon,
  iconOnly = false,
  "aria-label": ariaLabel,
  className,
  onClick,
  children,
}: {
  href: string;
  variant?: Variant;
  size?: Size;
  leadingIcon?: IconComponent;
  iconOnly?: boolean;
  "aria-label"?: string;
  className?: string;
  onClick?: MouseEventHandler<HTMLAnchorElement>;
  children?: ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-label={ariaLabel}
      onClick={onClick}
      className={cx(
        buttonStyles.base,
        buttonStyles.variant[variant],
        buttonStyles.size[size],
        iconOnly && buttonStyles.iconOnlySize[size],
        className,
      )}
    >
      {Icon && <Icon className={buttonStyles.icon[size]} aria-hidden />}
      {!iconOnly && children && <span className={buttonStyles.label[size]}>{children}</span>}
    </Link>
  );
}
