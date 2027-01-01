import type { ReactNode } from "react";

import { cx } from "@workspace/ui/utils/cx";

/**
 * The title block every module page opens with: an optional eyebrow, the page
 * title, a supporting line, and the page's primary actions.
 */
export interface PageHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  eyebrow?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

export function PageHeader({ title, description, eyebrow, actions, className }: PageHeaderProps) {
  return (
    <div className={cx("flex flex-wrap items-end justify-between gap-4", className)}>
      <div className="min-w-0">
        {eyebrow && <p className="text-overline text-text-tertiary">{eyebrow}</p>}
        <h1 className="page-title mt-1">{title}</h1>
        {description && <p className="page-subtitle mt-1 max-w-2xl">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
