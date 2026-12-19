import type { ReactNode } from "react";

import { RiCloseLine } from "@/lib/icons";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { ScrollFade, useScrollFade } from "@workspace/ui/components/foundations/scroll-fade/scroll-fade";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";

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

/**
 * The panel a chart opens when a bar is selected: one title, a count and a
 * dismiss action over a capped, scroll-faded list. Shared so every analytics
 * drill-down stays identical.
 */export function AnalyticsDrilldown({
  title,
  count,
  onClose,
  children,
}: {
  title: ReactNode;
  count: number;
  onClose: () => void;
  children: ReactNode;
}) {
  const fade = useScrollFade();

  return (
    <SectionCard
      title={
        <span className="flex items-baseline gap-2">
          <span className="truncate">{title}</span>
          <span className="shrink-0 text-body-2-regular text-text-tertiary">{count}</span>
        </span>
      }
      action={
        <Button
          size="xs"
          variant="ghost"
          iconOnly
          aria-label="Close details"
          leadingIcon={RiCloseLine}
          onClick={onClose}
        />
      }
    >
      <div className="relative">
        <div
          onScroll={fade.onScroll}
          className="flex max-h-64 flex-col overflow-y-auto overscroll-contain px-5 py-2"
        >
          {children}
        </div>
        <ScrollFade progress={fade.progress} />
      </div>
    </SectionCard>
  );
}

/** Compact KPI strip that sits under a section header and above the charts. */
export function AnalyticsMetrics({
  items,
}: {
  items: Array<{ label: string; value: string; hint?: string }>;
}) {
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {items.map((item) => (
        <div
          key={item.label}
          className="rounded-2xl border border-border-button-default bg-background-primary-default px-4 py-3"
        >
          <dt className="text-caption-1-regular text-text-tertiary">{item.label}</dt>
          <dd className="mt-0.5 text-title-2-semibold tabular-nums text-text-primary">{item.value}</dd>
          {item.hint && <p className="text-caption-1-regular text-text-tertiary">{item.hint}</p>}
        </div>
      ))}
    </dl>
  );
}
