"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import { RiAlertLine, RiCheckLine, RiDownloadLine } from "@/lib/icons";

import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { useLowStock } from "@workspace/api-client/hooks";

import { PharmacyMetricGrid, PharmacyTableHeading, PharmacyWorkspace } from "./pharmacy-workspace";
import { StockMeter, downloadCsv, formatQty } from "./pharmacy-utils";

type LowStockRow = {
  id: string;
  name: string;
  quantity: number;
  min_stock_threshold: number;
  location_id: string | null;
  location_name: string | null;
  gap: number;
};

export function LowStockView() {
  const { data, isLoading, isError, refetch } = useLowStock();
  const [search, setSearch] = useState("");

  const rows = useMemo<LowStockRow[]>(() => {
    const raw = (data?.data?.low_stock ?? []) as Array<Record<string, unknown>>;
    return raw
      .map((row) => {
        const quantity = Number(row.quantity ?? 0);
        const threshold = Number(row.min_stock_threshold ?? 0);
        return {
          id: String(row.id),
          name: String(row.name ?? "Medicine"),
          quantity,
          min_stock_threshold: threshold,
          location_id: (row.location_id as string | null) ?? null,
          location_name: (row.location_name as string | null) ?? null,
          gap: Math.max(0, threshold - quantity),
        };
      })
      .sort((a, b) => b.gap - a.gap || a.name.localeCompare(b.name));
  }, [data]);

  const totalShortage = rows.reduce((sum, row) => sum + row.gap, 0);
  const affectedLocations = new Set(rows.map((row) => row.location_id ?? "unassigned")).size;
  const medicinesToReplenish = new Set(rows.map((row) => row.id)).size;
  const outOfStockCount = rows.filter((row) => row.quantity <= 0).length;

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter((row) =>
      `${row.name} ${row.location_name ?? ""}`.toLowerCase().includes(needle),
    );
  }, [rows, search]);

  const exportCsv = () =>
    downloadCsv(
      "low-stock.csv",
      ["Medicine", "Location", "Available", "Minimum level", "To order"],
      filtered.map((row) => [row.name, row.location_name ?? "", formatQty(row.quantity), formatQty(row.min_stock_threshold), formatQty(row.gap)]),
    );

  const columns: DataTableColumn<LowStockRow>[] = [
    {
      id: "medicine",
      isRowHeader: true,
      header: "Medicine",
      cell: (row) => (
        <div className="min-w-0">
          <div className="font-medium text-text-primary">{row.name}</div>
          <div className="mt-0.5 text-caption-1-regular text-text-tertiary">
            {row.quantity <= 0 ? "Nothing left on the shelf" : "Running low"}
          </div>
        </div>
      ),
    },
    {
      id: "location",
      header: "Location",
      cell: (row) => row.location_name ?? <span className="text-text-tertiary">Unassigned</span>,
    },
    {
      id: "available",
      header: "Available",
      cell: (row) => (
        <div className="flex flex-col gap-1">
          <span className="font-medium tabular-nums text-text-error-primary">{formatQty(row.quantity)}</span>
          <StockMeter onHand={row.quantity} threshold={row.min_stock_threshold} />
        </div>
      ),
    },
    {
      id: "minimum",
      header: "Minimum level",
      cell: (row) => <span className="tabular-nums">{formatQty(row.min_stock_threshold)}</span>,
    },
    {
      id: "to_order",
      header: "To order",
      cell: (row) => <span className="font-semibold tabular-nums text-text-primary">{formatQty(row.gap)}</span>,
    },
    {
      id: "status",
      header: "Status",
      cell: (row) =>
        row.quantity <= 0 ? (
          <StatusBadge tone="danger">Out of stock</StatusBadge>
        ) : (
          <StatusBadge tone="warning">Low stock</StatusBadge>
        ),
    },
    {
      id: "actions",
      header: "Action",
      cell: (row) => (
        <Link
          href={`/my-work/stock?medicine=${row.id}&action=receive`}
          className="text-body-2-semibold text-text-accent outline-none hover:underline focus-visible:ring-2 focus-visible:ring-border-focus-ring"
        >
          Receive stock
        </Link>
      ),
    },
  ];

  return (
    <PharmacyWorkspace
      title="Low stock"
      description="Medicines at or below their minimum level, biggest gap first. Order the “to order” amount to get back above the minimum."
      actions={
        <Link
          href="/my-work/stock"
          className="inline-flex h-9 items-center justify-center rounded-lg border border-border-button-default px-3.5 text-body-2-semibold text-text-primary transition-colors hover:bg-background-secondary-hover"
        >
          Open stock overview
        </Link>
      }
    >
      <PharmacyMetricGrid
        items={[
          {
            label: "Medicines to replenish",
            value: medicinesToReplenish.toLocaleString(),
            detail: `${rows.length.toLocaleString()} stock ${rows.length === 1 ? "entry" : "entries"} across ${affectedLocations.toLocaleString()} ${affectedLocations === 1 ? "location" : "locations"}`,
            tone: medicinesToReplenish > 0 ? "warning" : "success",
          },
          { label: "Out of stock", value: outOfStockCount.toLocaleString(), detail: "Entries with nothing left to issue", tone: outOfStockCount > 0 ? "danger" : "success" },
          { label: "Units below minimum", value: totalShortage.toLocaleString(), detail: "Combined gap across the list", tone: totalShortage > 0 ? "warning" : "success" },
          { label: "Locations affected", value: affectedLocations.toLocaleString(), detail: "Places with a low-stock item" },
        ]}
      />

      <SectionCard className="p-5">
        <PharmacyTableHeading
          title="Replenishment list"
          description="“To order” is the gap to the minimum level. Receiving that amount brings the medicine back to safe stock."
          trailing={
            <span className="flex items-center gap-3">
              <span className="text-caption-1-medium tabular-nums text-text-tertiary">
                {filtered.length} {filtered.length === 1 ? "item" : "items"}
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
            aria-label="Low stock replenishment list"
            columns={columns}
            rows={filtered}
            rowId={(row) => `${row.id}-${row.location_id ?? "unassigned"}`}
            isLoading={isLoading}
            onResetFilters={search.trim() !== "" ? () => setSearch("") : undefined}
            filtersActive={search.trim() !== ""}
            toolbar={
              <div className="w-full sm:w-64">
                <Input value={search} onChange={(v: string) => setSearch(v)} placeholder="Search medicine or location" aria-label="Search low stock" />
              </div>
            }
            error={
              isError ? (
                <ErrorState
                  title="Could not load low stock"
                  message="The replenishment list did not load. Check your connection and try again."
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
                  title="All stock levels are healthy"
                  body="No medicine is at or below its minimum level. Items will appear here automatically when they run low."
                />
              ) : (
                <EmptyState
                  icon={RiAlertLine}
                  title="No low-stock items match this search"
                  body="Try a different medicine or location name."
                  action={
                    <Button variant="secondary" size="small" onClick={() => setSearch("")}>
                      Clear search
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
