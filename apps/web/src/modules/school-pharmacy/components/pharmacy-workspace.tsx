"use client";

import type { ReactNode } from "react";

import { cx } from "@workspace/ui/utils/cx";

type PharmacyWorkspaceProps = {
  title: string;
  description: string;
  actions?: ReactNode;
  children: ReactNode;
};

export function PharmacyWorkspace({ title, description, actions, children }: PharmacyWorkspaceProps) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <section className="overflow-hidden rounded-2xl border border-border-button-default bg-background-primary-default">
        <div className="flex flex-wrap items-end justify-between gap-4 px-5 py-5">
          <div className="min-w-0">
            <h1 className="text-title-1-semibold text-text-primary">{title}</h1>
            <p className="mt-1 max-w-2xl text-body-2-regular text-text-secondary">{description}</p>
          </div>
          {actions ? <div className="ms-auto flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      </section>
      {children}
    </div>
  );
}

export type PharmacyMetricTone = "danger" | "warning" | "success";

export type PharmacyMetric = {
  label: string;
  value: string | number;
  detail: string;
  /** Colour the value when it signals something that needs attention. */
  tone?: PharmacyMetricTone;
};

const TONE_VALUE_CLASS: Record<PharmacyMetricTone, string> = {
  danger: "text-text-error-primary",
  warning: "text-notification-warning-foreground",
  success: "text-state-success-text",
};

const TONE_DOT_CLASS: Record<PharmacyMetricTone, string> = {
  danger: "bg-text-error-primary",
  warning: "bg-notification-warning-foreground",
  success: "bg-state-success-text",
};

export function PharmacyMetricGrid({ items }: { items: PharmacyMetric[] }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {items.map((item) => {
        const body = (
          <>
            <span className="flex items-center gap-2 text-caption-1-medium text-text-secondary">
              {item.tone ? (
                <span aria-hidden className={cx("size-2 shrink-0 rounded-full", TONE_DOT_CLASS[item.tone])} />
              ) : null}
              {item.label}
            </span>
            <span
              className={cx(
                "mt-2 block text-title-1-semibold tabular-nums text-text-primary",
                item.tone ? TONE_VALUE_CLASS[item.tone] : undefined,
              )}
            >
              {item.value}
            </span>
            <span className="mt-1 block text-caption-1-regular text-text-tertiary">{item.detail}</span>
          </>
        );
        return (
          <section
            key={item.label}
            className="min-w-0 rounded-2xl border border-border-button-default bg-background-primary-default px-4 py-4"
          >
            {body}
          </section>
        );
      })}
    </div>
  );
}

export function PharmacyTableHeading({
  title,
  description,
  trailing,
}: {
  title: string;
  description?: string;
  trailing?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="text-body-1-semibold text-text-primary">{title}</h2>
        {description ? <p className="mt-1 text-body-2-regular text-text-secondary">{description}</p> : null}
      </div>
      {trailing}
    </div>
  );
}
