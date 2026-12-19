"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

const pharmacyTabs = [
  { href: "/my-work/stock", label: "Stock overview" },
  { href: "/my-work/medicines", label: "Medicines" },
  { href: "/my-work/stock/low-stock", label: "Low stock" },
  { href: "/my-work/stock/expiry", label: "Expiry alerts" },
] as const;

type PharmacyWorkspaceProps = {
  title: string;
  description: string;
  actions?: ReactNode;
  children: ReactNode;
};

export function PharmacyWorkspace({
  title,
  description,
  actions,
  children,
}: PharmacyWorkspaceProps) {
  const pathname = usePathname();

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <section className="overflow-hidden rounded-2xl border border-border-secondary bg-background-primary-default">
        <div className="flex flex-wrap items-end justify-between gap-4 px-5 py-5 sm:px-6 sm:py-6">
          <div className="min-w-0">
            <p className="mb-2 flex items-center gap-2 text-caption-1-semibold uppercase tracking-[0.14em] text-text-tertiary">
              <span>School health</span>
              <span aria-hidden="true">/</span>
              <span>Pharmacy operations</span>
            </p>
            <h1 className="text-title-1-semibold text-text-primary">{title}</h1>
            <p className="mt-1 max-w-2xl text-body-2-regular text-text-secondary">
              {description}
            </p>
          </div>
          {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
        <div className="border-t border-border-secondary px-3 py-2 sm:px-5">
          <nav aria-label="Pharmacy workspace" className="flex gap-1 overflow-x-auto">
            {pharmacyTabs.map((tab) => {
              const active = pathname === tab.href;
              return (
                <Link
                  key={tab.href}
                  href={tab.href}
                  aria-current={active ? "page" : undefined}
                  className={
                    active
                      ? "shrink-0 rounded-lg bg-accent-800 px-3.5 py-2 text-body-2-semibold text-text-white"
                      : "shrink-0 rounded-lg px-3.5 py-2 text-body-2-medium text-text-secondary transition-colors hover:bg-background-secondary-hover hover:text-text-primary"
                  }
                >
                  {tab.label}
                </Link>
              );
            })}
          </nav>
        </div>
      </section>
      {children}
    </div>
  );
}

export type PharmacyMetric = {
  label: string;
  value: string | number;
  detail: string;
};

export function PharmacyMetricGrid({ items }: { items: PharmacyMetric[] }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {items.map((item) => (
        <section
          key={item.label}
          className="min-w-0 rounded-xl border border-border-secondary bg-background-primary-default px-4 py-4"
        >
          <p className="text-caption-1-medium text-text-secondary">{item.label}</p>
          <p className="mt-2 text-title-1-semibold tabular-nums text-text-primary">{item.value}</p>
          <p className="mt-1 text-caption-1-regular text-text-tertiary">{item.detail}</p>
        </section>
      ))}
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
        {description ? (
          <p className="mt-1 text-body-2-regular text-text-secondary">{description}</p>
        ) : null}
      </div>
      {trailing}
    </div>
  );
}
