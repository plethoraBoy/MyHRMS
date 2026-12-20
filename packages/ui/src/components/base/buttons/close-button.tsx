import type { ButtonHTMLAttributes, Ref } from "react";
import { cx } from "@workspace/ui/utils/cx";

/**
 * Compact circular dismiss control - the "X" on announcements, toasts, modals
 * and drawers. It ships its own glyph rather than taking an icon so every X is
 * identical. Each size draws its own SVG in a matching viewBox, so the stroke
 * is a true CSS pixel value at every size instead of a scaled approximation.
 *
 * Sizes: 2xs 16px · xs 20px · sm 24px · md 32px.
 */

type CloseButtonSize = "2xs" | "xs" | "sm" | "md";

export interface CloseButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  size?: CloseButtonSize;
  /** Accessible name - required, there is no visible label. */
  "aria-label": string;
  ref?: Ref<HTMLButtonElement>;
}

const sizeClass: Record<CloseButtonSize, string> = {
  "2xs": "size-4",
  xs: "size-5",
  sm: "size-6",
  md: "size-8",
};

const glyphSize: Record<CloseButtonSize, number> = {
  "2xs": 6.8,
  xs: 10.8,
  sm: 12.6,
  md: 16.2,
};

const strokeWidth: Record<CloseButtonSize, number> = {
  "2xs": 1.6,
  xs: 2,
  sm: 2,
  md: 2.5,
};

const glyphInset: Record<CloseButtonSize, number> = {
  "2xs": 0.57,
  xs: 2,
  sm: 2,
  md: 2,
};

export function CloseButton({ size = "xs", className, type = "button", ref, ...props }: CloseButtonProps) {
  const glyph = glyphSize[size];
  const inset = glyphInset[size];
  const stroke = strokeWidth[size];

  return (
    <button
      ref={ref}
      type={type}
      className={cx(
        "inline-flex shrink-0 cursor-pointer select-none items-center justify-center rounded-full",
        "bg-background-tertiary-default text-foreground-icon-secondary",
        "transition-colors duration-150 ease hover:text-text-primary",
        "outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-border-focus-ring",
        sizeClass[size],
        className,
      )}
      {...props}
    >
      <svg width={glyph} height={glyph} viewBox={`0 0 ${glyph} ${glyph}`} fill="none" aria-hidden>
        <path d={`M${inset} ${inset}L${glyph - inset} ${glyph - inset}`} stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" />
        <path d={`M${glyph - inset} ${inset}L${inset} ${glyph - inset}`} stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" />
      </svg>
    </button>
  );
}
