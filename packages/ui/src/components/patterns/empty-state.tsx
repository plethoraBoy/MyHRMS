import type { ComponentType, ReactNode } from "react";

/**
 * Quiet placeholder for an empty list, table or workspace. The icon sits in a
 * soft disc so the block keeps a visual anchor without shouting.
 */
export interface EmptyStateProps {
  icon?: ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;
  title: ReactNode;
  body?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ icon: Icon, title, body, action, className }: EmptyStateProps) {
  return (
    <div className={className ?? "flex flex-col items-center justify-center gap-2 px-6 py-14 text-center"}>
      {Icon && (
        <span className="flex size-10 items-center justify-center rounded-full bg-background-secondary-default ring-1 ring-border-button-default">
          <Icon className="size-5 text-foreground-icon-tertiary" aria-hidden />
        </span>
      )}
      <p className="text-body-medium text-text-primary">{title}</p>
      {body && <p className="max-w-sm text-body-2-regular text-text-secondary">{body}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/**
 * Inline failure state. It always says what failed (or at least that something
 * did) and offers the retry when the caller has one.
 */
export interface ErrorStateProps {
  title?: ReactNode;
  message?: ReactNode;
  retry?: ReactNode;
}

export function ErrorState({ title = "Something went wrong", message, retry }: ErrorStateProps) {
  return (
    <div role="alert" className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
      <p className="text-body-medium text-text-primary">{title}</p>
      {message && <p className="max-w-md text-body-2-regular text-text-error-primary">{message}</p>}
      {retry && <div className="mt-2">{retry}</div>}
    </div>
  );
}
