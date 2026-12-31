"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import { RiCheckLine, RiDownloadLine } from "@/lib/icons";

import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { formatDate } from "@workspace/shared/format";
import { useExpiryAlerts } from "@workspace/api-client/hooks";

import { PharmacyMetricGrid, PharmacyTableHeading, PharmacyWorkspace } from "./pharmacy-workspace";
import { ExpiryPill, FilterChips, daysUntil, downloadCsv, formatQty } from "./pharmacy-utils";

type ExpiryRow = {
  id: string;
  batch_number: string;
  medicine_name: string;
  expiry_date: string;
  quantity: number;
  days: number | null;
};

type ExpiryFilter = "all" | "soon" | "later";

export function ExpiryAlertsView() {
  const { data, isLoading, isError, refetch } = useExpiryAlerts();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ExpiryFilter>("all");

  const rows = useMemo<ExpiryRow[]>(
    () =>
      (((data?.data?.expiring ?? []) as Array<Record<string, unknown>>).map((row) => ({
        id: String(row.id),
        batch_number: String(row.batch_number ?? ""),
        medicine_name: String(row.medicine_name ?? "Medicine"),
        expiry_date: String(row.expiry_date ?? ""),
        quantity: Number(row.quantity ?? 0),
        days: daysUntil(String(row.expiry_date ?? "")),
      })) as ExpiryRow[]).sort((a, b) => (a.days ?? 9999) - (b.days ?? 9999)),
    [data],
  );

  const withinWeek = rows.filter((row) => row.days !== null && row.days >= 0 && row.days <= 7).length;
  const laterCount = rows.filter((row) => row.days !== null && row.days > 7 && row.days <= 30).length;
  const unitsAtRisk = rows.reduce((sum, row) => sum + row.quantity, 0);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (filter === "soon" && !(row.days !== null && row.days <= 7)) return false;
      if (filter === "later" && !(row.days !== null && row.days > 7)) return false;
      if (needle && !`${row.medicine_name} ${row.batch_number}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [rows, filter, search]);

  const filtersActive = search.trim() !== "" || filter !== "all";

  const clearFilters = () => {
    setSearch("");
    setFilter("all");
  };

  const exportCsv = () =>
    downloadCsv(
      "expiry-alerts.csv",
      ["Medicine", "Batch", "Expiry date", "Days left", "Quantity"],
      filtered.map((row) => [row.medicine_name, row.batch_number, row.expiry_date, row.days === null ? "" : String(row.days), formatQty(row.quantity)]),
    );

  const columns: DataTableColumn<ExpiryRow>[] = [
    {
      id: "medicine",
      isRowHeader: true,
      header: "Medicine",
      cell: (row) => (
        <div className="min-w-0">
          <div className="font-medium text-text-primary">{row.medicine_name}</div>
          <div className="mt-0.5 text-caption-1-regular text-text-tertiary">Batch {row.batch_number}</div>
        </div>
      ),
    },
    {
      id: "expiry_date",
      header: "Expiry date",
      cell: (row) => (
        <div className="flex flex-col gap-1">
          <span className="tabular-nums text-text-primary">{formatDate(row.expiry_date)}</span>
          <ExpiryPill date={row.expiry_date} />
        </div>
      ),
    },
    {
      id: "quantity",
      header: "Quantity left",
      cell: (row) => <span className="font-medium tabular-nums text-text-primary">{formatQty(row.quantity)}</span>,
    },
    {
      id: "advice",
      header: "What to do",
      cell: (row) =>
        row.days !== null && row.days <= 7 ? (
          <span className="text-text-error-primary">Use this batch first, or remove it if expired</span>
        ) : (
          <span className="text-text-secondary">Plan to use it within the month</span>
        ),
    },
    {
      id: "actions",
      header: "Action",
      cell: () => (
        <Link
          href="/my-work/stock"
          className="text-body-2-semibold text-text-accent outline-none hover:underline focus-visible:ring-2 focus-visible:ring-border-focus-ring"
        >
          View in stock
        </Link>
      ),
    },
  ];

  return (
    <PharmacyWorkspace
      title="Expiry alerts"
      description="Batches expiring within 30 days, soonest first. Use these batches before newer stock."
      actions={
        <Link
          href="/my-work/stock"
          className="inline-flex h-9 items-center justify-center rounded-lg border border-border-button-default px-3.5 text-body-2-semibold text-text-primary transition-colors hover:bg-background-secondary-hover"
        >
          View batch inventory
        </Link>
      }
    >
      <PharmacyMetricGrid
        items={[
          {
            label: "Batches expiring in 30 days",
            value: rows.length.toLocaleString(),
            detail: "Within the alert window",
          },
          {
            label: "Due within 7 days",
            value: withinWeek.toLocaleString(),
            detail: "Act on these first",
            tone: withinWeek > 0 ? "danger" : "success",
          },
          {
            label: "Due in 8 to 30 days",
            value: laterCount.toLocaleString(),
            detail: "Plan rotation ahead",
            tone: laterCount > 0 ? "warning" : "success",
          },
          { label: "Units approaching expiry", value: unitsAtRisk.toLocaleString(), detail: "Across the batches listed" },
        ]}
      />

      <SectionCard className="p-5">
        <PharmacyTableHeading
          title="Expiring batches"
          description="Soonest expiry first, so the top of the list is always the most urgent."
          trailing={
            <span className="flex items-center gap-3">
              <span className="text-caption-1-medium tabular-nums text-text-tertiary">
                {filtered.length} {filtered.length === 1 ? "batch" : "batches"}
              </span>
              <Button variant="secondary" size="small" leadingIcon={RiDownloadLine} disabled={filtered.length === 0} onClick={exportCsv}>
                Export
              </Button>
            </span>
          }
        />

        <div className="mt-4">
          <DataTable
            flush
            aria-label="Medicine batch expiry list"
            columns={columns}
            rows={filtered}
            rowId={(row) => row.id}
            isLoading={isLoading}
            onResetFilters={filtersActive ? clearFilters : undefined}
            filtersActive={filtersActive}
            toolbar={
              <>
                <div className="w-full sm:w-64">
                  <Input value={search} onChange={(v: string) => setSearch(v)} placeholder="Search medicine or batch" aria-label="Search expiring batches" />
                </div>
                <FilterChips<ExpiryFilter>
                  ariaLabel="Filter by time to expiry"
                  value={filter}
                  onChange={setFilter}
                  options={[
                    { value: "all", label: "All 30 days", count: rows.length },
                    { value: "soon", label: "Within 7 days", count: withinWeek },
                    { value: "later", label: "8 to 30 days", count: laterCount },
                  ]}
                />
              </>
            }
            error={
              isError ? (
                <ErrorState
                  title="Could not load expiry alerts"
                  message="The expiry list did not load. Check your connection and try again."
                  retry={
                    <Button variant="secondary" size="small" onClick={() => void refetch()}>
                      Try again
                    </Button>
                  }
                />
              ) : undefined
            }
            empty={
              rows.length === 0 ? (
                <EmptyState
                  icon={RiCheckLine}
                  title="No expiry actions needed"
                  body="No batches expire within the next 30 days. New alerts appear here as dates approach."
                />
              ) : (
                <EmptyState
                  title="No batches match these filters"
                  body="Try a different search, or clear the filters."
                  action={
                    <Button variant="secondary" size="small" onClick={clearFilters}>
                      Clear filters
                    </Button>
                  }
                />
              )
            }
          />
        </div>
      </SectionCard>
    </PharmacyWorkspace>
  );
}
