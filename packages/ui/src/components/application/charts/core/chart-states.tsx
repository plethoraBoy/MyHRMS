import type { ReactNode } from "react";
import { RiBarChartBoxLine, RiRefreshLine } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { cx } from "@workspace/ui/utils/cx";

export interface ChartLoadingStateProps {
  height?: number;
  className?: string;
}

/** Skeleton in the shape of a chart body, so the card never jumps on load. */
export function ChartLoadingState({ height = 240, className }: ChartLoadingStateProps) {
  return (
    <div
      aria-busy="true"
      aria-live="polite"
      className={cx("flex flex-col justify-end gap-3 px-1 pt-4", className)}
      style={{ height }}
    >
      <div className="flex flex-1 items-end gap-2">
        {[45, 70, 55, 85, 62, 92, 74, 58, 80, 66, 90, 72].map((percent, index) => (
          <Skeleton
            key={index}
            className="flex-1"
            style={{ height: `${percent}%` }}
          />
        ))}
      </div>
      <div className="flex justify-between gap-2">
        {[0, 1, 2, 3, 4, 5].map((index) => (
          <Skeleton key={index} shape="text" className="h-2 w-8" />
        ))}
      </div>
    </div>
  );
}

export interface ChartEmptyStateProps {
  title?: string;
  body?: string;
  action?: ReactNode;
  height?: number;
}

export function ChartEmptyState({
  title = "No data for this period",
  body = "Adjust the filters or pick another period to see results.",
  action,
  height,
}: ChartEmptyStateProps) {
  return (
    <div className="flex items-center justify-center" style={height ? { minHeight: height } : undefined}>
      <EmptyState icon={RiBarChartBoxLine} title={title} body={body} action={action} />
    </div>
  );
}

export interface ChartErrorStateProps {
  title?: string;
  message?: string;
  onRetry?: () => void;
  height?: number;
}

export function ChartErrorState({
  title = "Unable to load this chart",
  message,
  onRetry,
  height,
}: ChartErrorStateProps) {
  return (
    <div className="flex items-center justify-center" style={height ? { minHeight: height } : undefined}>
      <ErrorState
        title={title}
        message={message}
        retry={
          onRetry ? (
            <Button variant="secondary" size="small" leadingIcon={RiRefreshLine} onClick={onRetry}>
              Try again
            </Button>
          ) : undefined
        }
      />
    </div>
  );
}
