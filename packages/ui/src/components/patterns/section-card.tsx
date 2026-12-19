import type { ReactNode } from "react";

import { cx } from "@workspace/ui/utils/cx";

export interface SectionCardProps {
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}

/** The standard bordered surface for a titled block of content. */
export function SectionCard({
  title,
  description,
  action,
  footer,
  children,
  className,
  bodyClassName,
}: SectionCardProps) {
  return (
    <section
      className={cx(
        "overflow-hidden rounded-3xl border border-border-button-default bg-background-primary-default shadow-card",
        className,
      )}
    >
      {(title || action) && (
        <header className="flex flex-wrap items-start justify-between gap-4 px-6 py-5">
          <div className="min-w-0">
            {title && <h2 className="text-title-3-semibold text-text-primary">{title}</h2>}
            {description && (
              <p className="mt-1 text-body-2-regular text-text-secondary">{description}</p>
            )}
          </div>
          {action}
        </header>
      )}
      <div className={bodyClassName}>{children}</div>
      {footer && <div className="border-t border-separator-border">{footer}</div>}
    </section>
  );
}
