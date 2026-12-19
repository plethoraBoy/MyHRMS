import type { ReactNode } from "react";

import { cx } from "@workspace/ui/utils/cx";

/**
 * Compact list card: a rounded surface of stacked rows separated by hairlines.
 * Each row is a leading slot (avatar / icon), a title line with an optional
 * secondary line, and a trailing slot (badges / icon actions).
 *
 * Sits inside a page or replaces the inner block of a SectionCard; pass
 * `flush` when the list already lives inside another card so the chrome
 * doesn't nest.
 */

export interface ListRowProps {
  /** Avatar, icon or status dot rendered before the text. */
  leading?: ReactNode;
  title: ReactNode;
  /** Secondary line under the title. */
  description?: ReactNode;
  /** Badges, meta text or icon buttons rendered at the end of the row. */
  trailing?: ReactNode;
  className?: string;
}

export function ListRow({ leading, title, description, trailing, className }: ListRowProps) {
  return (
    <div className={cx("flex items-center gap-3 px-4 py-3", className)}>
      {leading && <div className="shrink-0">{leading}</div>}
      <div className="min-w-0 flex-1">
        <p className="text-body-2-medium text-text-primary">{title}</p>
        {description && <p className="mt-0.5 text-caption-1-regular text-text-secondary">{description}</p>}
      </div>
      {trailing && <div className="flex shrink-0 items-center gap-2">{trailing}</div>}
    </div>
  );
}

export interface ListCardProps {
  children: ReactNode;
  className?: string;
  /** Drop the card chrome (border, radius, shadow) when nested in another card. */
  flush?: boolean;
}

export function ListCard({ children, className, flush = false }: ListCardProps) {
  return (
    <div
      className={cx(
        "overflow-hidden divide-y divide-separator-border",
        !flush && "rounded-3xl border border-border-button-default bg-background-primary-default shadow-card",
        className,
      )}
    >
      {children}
    </div>
  );
}
