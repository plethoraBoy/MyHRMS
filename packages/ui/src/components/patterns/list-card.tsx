import type { ReactNode } from "react";

import { cx } from "@workspace/ui/utils/cx";

/**
 * Compact list surface: stacked rows separated by hairlines. A row is a
 * leading slot (avatar, icon, dot), a title with an optional second line, and
 * a trailing slot (badges, meta, icon actions).
 *
 * Use `flush` when the list already sits inside another card, so the chrome
 * doesn't nest.
 */

export interface ListRowProps {
  leading?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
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
  flush?: boolean;
}

export function ListCard({ children, className, flush = false }: ListCardProps) {
  return (
    <div
      className={cx(
        "divide-y divide-separator-border overflow-hidden",
        !flush && "rounded-3xl border border-border-button-default bg-background-primary-default shadow-card",
        className,
      )}
    >
      {children}
    </div>
  );
}
