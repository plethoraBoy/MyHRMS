/* eslint-disable @next/next/no-img-element */
import type { HTMLAttributes, Ref } from "react";
import { cx } from "@workspace/ui/utils/cx";

/**
 * Identity disc: a photo when `src` is given, otherwise centred initials on a
 * tinted surface.
 *
 * Sizes: xs 20 (breadcrumb marks), sm 24 (table rows), md 32 (workspaces,
 * team cards), lg 36 (people cards).
 */
export type AvatarSize = "xs" | "sm" | "md" | "lg";
export type AvatarColor = "neutral" | "blue" | "lime" | "pink";

export interface AvatarProps extends HTMLAttributes<HTMLSpanElement> {
  size?: AvatarSize;
  color?: AvatarColor;
  /** Photo URL. Wins over `initials`. */
  src?: string;
  alt?: string;
  /** Fallback initials, e.g. "M". */
  initials?: string;
  ref?: Ref<HTMLSpanElement>;
}

const sizeClass: Record<AvatarSize, string> = {
  xs: "size-5 text-[10px] font-semibold leading-[15px]",
  sm: "size-6 text-caption-1-semibold tracking-normal",
  md: "size-8 text-headline-semibold",
  lg: "size-9 text-[18px] font-semibold leading-6",
};

const colorClass: Record<AvatarColor, string> = {
  neutral: "bg-avatar-neutral-background text-text-secondary",
  blue: "bg-accent-200 text-accent-900",
  lime: "bg-lime-200 text-lime-900",
  pink: "bg-pink-200 text-pink-900",
};

export function Avatar({
  size = "md",
  color = "neutral",
  src,
  alt,
  initials,
  className,
  ref,
  ...props
}: AvatarProps) {
  return (
    <span
      ref={ref}
      className={cx(
        "inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full text-center align-middle",
        "transition-[width,height,font-size] duration-200 ease",
        sizeClass[size],
        colorClass[color],
        className,
      )}
      {...props}
    >
      {src ? (
        <img src={src} alt={alt ?? ""} loading="lazy" decoding="async" className="size-full object-cover" />
      ) : (
        initials
      )}
    </span>
  );
}
