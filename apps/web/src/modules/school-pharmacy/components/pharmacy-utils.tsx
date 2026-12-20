"use client";

import type { ReactNode } from "react";

import { api } from "@workspace/api-client/client";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { ProgressTrack } from "@workspace/ui/components/base/progress/progress";
import { cx } from "@workspace/ui/utils/cx";
import type { Medicine, StockBalance } from "@workspace/shared/types";

/* ------------------------------------------------------------------ numbers */

export function formatQty(value: number | string | null | undefined): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return "0";
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

export function toISODate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function todayISO(): string {
  return toISODate(new Date());
}

/** Whole days from today until a YYYY-MM-DD date (negative when past). */
export function daysUntil(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const target = new Date(`${iso.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(target.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.ceil((target.getTime() - today.getTime()) / 86_400_000);
}

export function expiryBadge(days: number | null): { label: string; tone: StatusTone } | null {
  if (days === null) return null;
  if (days < 0) return { label: `Expired ${Math.abs(days)}d ago`, tone: "danger" };
  if (days === 0) return { label: "Expires today", tone: "danger" };
  if (days === 1) return { label: "1 day left", tone: "warning" };
  if (days <= 30) return { label: `${days} days left`, tone: "warning" };
  return { label: `${days} days left`, tone: "neutral" };
}

export function ExpiryPill({ date }: { date: string | null | undefined }) {
  const badge = expiryBadge(daysUntil(date));
  if (!badge) return <span className="text-text-tertiary">—</span>;
  return <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>;
}

/* --------------------------------------------------------------- stock meter */

/**
 * The signature detail of the pharmacy pages: how much is left compared with
 * the medicine's minimum level. Colour is never the only signal — the caption
 * always spells out the gap in words.
 */
export function StockMeter({ onHand, threshold }: { onHand: number; threshold: number }) {
  if (!(threshold > 0)) {
    return <p className="text-caption-1-regular text-text-tertiary">No minimum set</p>;
  }
  const low = onHand <= threshold;
  const near = !low && onHand <= threshold * 1.25;
  const gap = threshold - onHand;
  const percentage = Math.min(100, Math.max(0, (onHand / threshold) * 100));
  return (
    <div className="flex w-28 flex-col gap-1">
      <ProgressTrack
        percentage={percentage}
        size="sm"
        className={
          low
            ? "text-text-error-primary"
            : near
              ? "text-notification-warning-foreground"
              : undefined
        }
      />
      <p
        className={cx(
          "text-caption-1-regular",
          low
            ? "text-text-error-primary"
            : near
              ? "text-notification-warning-foreground"
              : "text-text-tertiary",
        )}
      >
        {low
          ? onHand <= 0
            ? `Out of stock · min ${formatQty(threshold)}`
            : `${formatQty(gap)} below min ${formatQty(threshold)}`
          : near
            ? `Close to min ${formatQty(threshold)}`
            : `Min ${formatQty(threshold)}`}
      </p>
    </div>
  );
}

/* -------------------------------------------------------------- filter chips */

export interface FilterChipOption<T extends string> {
  value: T;
  label: string;
  count?: number;
}

export function FilterChips<T extends string>({
  ariaLabel,
  options,
  value,
  onChange,
}: {
  ariaLabel: string;
  options: FilterChipOption<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="inline-flex flex-wrap gap-1 rounded-xl border border-border-button-default bg-background-secondary-default p-1"
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={cx(
              "rounded-lg px-3 py-1.5 text-body-2-medium outline-none transition-colors",
              "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
              active
                ? "bg-text-primary text-background-primary-default"
                : "text-text-secondary hover:bg-background-secondary-hover hover:text-text-primary",
            )}
          >
            {option.label}
            {option.count !== undefined ? (
              <span className="ms-1.5 tabular-nums opacity-75">{option.count}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/* ----------------------------------------------------------------- CSV export */

function csvEscape(value: unknown): string {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const lines = [headers.join(","), ...rows.map((row) => row.map(csvEscape).join(","))];
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

/* ------------------------------------------------------------ fetch-all pages
   Filters, counts and on-hand totals must describe the whole catalogue, not
   the first page. Pages are fetched one at a time (no burst of parallel
   requests), deduped by id, and stop at an empty/short page or a hard cap. */

const MAX_CATALOGUE_PAGES = 50;

async function fetchAllPages<T>(
  fetchPage: (page: number) => Promise<{ data: T[]; meta?: { total: number; per_page: number } }>,
  idOf: (row: T) => string,
): Promise<T[]> {
  const byId = new Map<string, T>();
  let page = 1;
  let total = Infinity;
  while (page <= MAX_CATALOGUE_PAGES) {
    const result = await fetchPage(page);
    for (const row of result.data) byId.set(idOf(row), row);
    if (result.meta) total = result.meta.total;
    const perPage = result.meta?.per_page ?? result.data.length;
    if (result.data.length === 0 || byId.size >= total || (perPage > 0 && result.data.length < perPage)) {
      break;
    }
    page += 1;
  }
  return [...byId.values()];
}

export function fetchAllMedicines(): Promise<Medicine[]> {
  return fetchAllPages((page) => api.medicines({ page, per_page: 100 }), (row) => row.id);
}

export function fetchAllBalances(): Promise<StockBalance[]> {
  return fetchAllPages((page) => api.stockBalances({ page, per_page: 200 }), (row) => row.id);
}

/* ---------------------------------------------------------------- field hint */

export function FieldHint({ children }: { children: ReactNode }) {
  return <p className="mt-1 text-caption-1-regular text-text-tertiary">{children}</p>;
}

export function FieldError({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="mt-1 text-caption-1-medium text-text-error-primary">
      {children}
    </p>
  );
}
