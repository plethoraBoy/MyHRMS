import type { ReactNode } from "react";

/** Quiet heading that separates an analytics band from the operational UI. */
export function AnalyticsSectionHeader({
  title,
  description,
  action,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-title-2-medium text-text-primary">{title}</h2>
        {description && <p className="mt-0.5 text-body-2-regular text-text-secondary">{description}</p>}
      </div>
      {action}
    </div>
  );
}
