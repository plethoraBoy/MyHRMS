import type { ReactNode } from "react";

import { cx } from "@workspace/ui/utils/cx";

export interface PageHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  eyebrow?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

/** Consistent page title block used by every HRMS module page. */
export function PageHeader({ title, description, eyebrow, actions, className }: PageHeaderProps) {
  return (
    <div className={cx("flex flex-wrap items-end justify-between gap-4", className)}>
      <div className="min-w-0">
        {eyebrow && <p className="text-caption-1-semibold text-text-tertiary">{eyebrow}</p>}
        <h1 className="mt-1 text-display-4-medium text-text-primary">{title}</h1>
        {description && <p className="mt-1 text-body-regular text-text-secondary">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
