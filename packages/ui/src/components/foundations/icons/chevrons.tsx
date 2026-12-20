import type { SVGProps } from "react";
import { cx } from "@workspace/ui/utils/cx";

/**
 * The system's small chevron glyphs, drawn as vectors so their stroke stays a
 * crisp CSS-pixel weight at each size. They render currentColor and size via
 * Tailwind `size-*` utilities exactly like Remix icons.
 */

type IconProps = SVGProps<SVGSVGElement>;

/** 16px rounded 2px-stroke chevron: select triggers and disclosures. */
export function ChevronDownSmall(props: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden {...props}>
      <path
        d="M4 6.5 7.293 9.793a1 1 0 0 0 1.414 0L12 6.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** 12px rounded 1.5px-stroke chevron, mirrored in RTL: breadcrumb separator. */
export function ChevronRightSmall({ className, ...props }: IconProps) {
  return (
    <svg viewBox="0 0 12 12" fill="none" aria-hidden {...props} className={cx("rtl:rotate-180", className)}>
      <path
        d="M4.5 3 7.146 5.646a.5.5 0 0 1 0 .708L4.5 9"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** 16px stacked up/down chevrons: workspace and account switchers. */
export function ChevronUpDownSmall(props: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden {...props}>
      <path d="M5 14 8 11 11 14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5 2 8 5 11 2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** 24px filled rounded triangle: table column sort indicator. */
export function ChevronSortDown(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden {...props}>
      <path
        d="M12.707 15.293a1 1 0 0 1-1.414 0l-3.586-3.586c-.63-.63-.184-1.707.707-1.707h7.172c.89 0 1.337 1.077.707 1.707l-3.586 3.586Z"
        fill="currentColor"
      />
    </svg>
  );
}
