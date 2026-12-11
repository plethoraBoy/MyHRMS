"use client";

import type { ReactNode } from "react";

import { cx } from "@workspace/ui/utils/cx";

import { ChartEmptyState, ChartErrorState, ChartLoadingState } from "./chart-states";

export interface ChartHeaderProps {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

export function ChartTitle({ children, className }: { children: ReactNode; className?: string }) {
  return <h3 className={cx("text-title-3-semibold text-text-primary", className)}>{children}</h3>;
}

export function ChartDescription({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cx("mt-0.5 text-body-2-regular text-text-secondary", className)}>{children}</p>;
}

export function ChartHeader({ title, description, actions, className }: ChartHeaderProps) {
  return (
    <header className={cx("flex flex-wrap items-start justify-between gap-3 px-5 pt-4", className)}>
      <div className="min-w-0">
        {title && <ChartTitle>{title}</ChartTitle>}
        {description && <ChartDescription>{description}</ChartDescription>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-1.5">{actions}</div>}
    </header>
  );
}

export interface ChartCardProps {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  loading?: boolean;
  error?: Error | null;
  empty?: boolean;
  emptyTitle?: string;
  emptyBody?: string;
  emptyAction?: ReactNode;
  onRetry?: () => void;
  /** Reserved body height, in pixels; prevents layout shift across states. */
  height?: number;
  className?: string;
  bodyClassName?: string;
  ariaLabel?: string;
}

/**
 * The shared analytics surface: one bordered card with a consistent header,
 * state handling and body padding. Every chart renders inside it, so a
 * dashboard reads as one system instead of eighteen one-off widgets.
 */
export function ChartCard({
  title,
  description,
  actions,
  footer,
  children,
  loading = false,
  error = null,
  empty = false,
  emptyTitle,
  emptyBody,
  emptyAction,
  onRetry,
  height,
  className,
  bodyClassName,
  ariaLabel,
}: ChartCardProps) {
  const hasHeader = Boolean(title || description || actions);
  return (
    <section
      aria-label={ariaLabel ?? (typeof title === "string" ? title : undefined)}
      aria-busy={loading || undefined}
      className={cx(
        "flex min-w-0 flex-col rounded-3xl border border-border-button-default bg-background-primary-default shadow-card",
        className,
      )}
    >
      {hasHeader && <ChartHeader title={title} description={description} actions={actions} />}
      <div className={cx("min-w-0 flex-1 px-5 pt-4 pb-5", bodyClassName)}>
        {loading ? (
          <ChartLoadingState height={height} />
        ) : error ? (
          <ChartErrorState message={error.message} onRetry={onRetry} height={height} />
        ) : empty ? (
          <ChartEmptyState title={emptyTitle} body={emptyBody} action={emptyAction} height={height} />
        ) : (
          children
        )}
      </div>
      {footer && <div className="border-t border-separator-border px-5 py-3">{footer}</div>}
    </section>
  );
}
