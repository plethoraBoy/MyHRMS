"use client";

import Link from "next/link";

import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { DataTable } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { useLowStock } from "@workspace/api-client/hooks";

import { PharmacyMetricGrid, PharmacyTableHeading, PharmacyWorkspace } from "./pharmacy-workspace";

export function LowStockView() {
  const { data, isLoading, isError, refetch } = useLowStock();
  const rows = data?.data?.low_stock ?? [];
  const totalShortage = rows.reduce(
    (sum: number, row: any) =>
      sum + Math.max(0, Number(row.min_stock_threshold) - Number(row.quantity)),
    0,
  );
  const affectedLocations = new Set(
    rows.map((row: any) => row.location_name).filter(Boolean),
  ).size;

  const tableRows = rows.map((row: any) => ({
    ...row,
    reorder_quantity: Math.max(
      0,
      Number(row.min_stock_threshold) - Number(row.quantity),
    ),
  }));

  return (
    <PharmacyWorkspace
      title="Low stock alerts"
      description="A focused replenishment queue for medicines that have reached or fallen below their minimum stock level."
      actions={
        <Link
          href="/my-work/stock"
          className="inline-flex h-9 items-center justify-center rounded-lg border border-border-secondary px-3.5 text-body-2-semibold text-text-primary transition-colors hover:bg-background-secondary-hover"
        >
          Open stock overview
        </Link>
      }
    >
      <PharmacyMetricGrid
        items={[
          { label: "Medicines to replenish", value: rows.length, detail: "Items at or below their minimum level" },
          { label: "Units below threshold", value: totalShortage.toLocaleString(), detail: "Combined quantity gap to minimum stock" },
          { label: "Locations affected", value: affectedLocations, detail: "Schools with a low-stock item" },
          { label: "Queue status", value: rows.length ? "Action needed" : "Healthy", detail: rows.length ? "Review replenishment requirements" : "No replenishment actions pending" },
        ]}
      />

      <SectionCard className="p-5">
        <div className="mb-4">
          <PharmacyTableHeading
            title="Replenishment queue"
            description="Compare available quantities with each medicine's configured minimum stock threshold."
            trailing={
              <span className="text-caption-1-medium tabular-nums text-text-tertiary">
                {rows.length} {rows.length === 1 ? "item" : "items"}
              </span>
            }
          />
        </div>

        {isLoading ? (
          <div className="flex h-48 items-center justify-center text-body-2-regular text-text-tertiary">
            Loading replenishment alerts…
          </div>
        ) : isError ? (
          <ErrorState
            title="Could not load low stock alerts"
            message="The replenishment queue could not be retrieved. Try again."
            retry={<Button variant="secondary" size="small" onClick={() => void refetch()}>Try again</Button>}
          />
        ) : tableRows.length > 0 ? (
          <DataTable
            aria-label="Low stock replenishment queue"
            columns={[
              {
                id: "medicine",
                isRowHeader: true,
                header: "Medicine",
                cell: (row: any) => (
                  <div className="min-w-0">
                    <div className="font-medium text-text-primary">{row.name}</div>
                    <div className="mt-0.5 text-caption-1-regular text-text-tertiary">
                      Ref. {row.id}
                    </div>
                  </div>
                ),
              },
              {
                id: "location_name",
                header: "Location",
                cell: (row: any) => row.location_name ?? "—",
              },
              {
                id: "quantity",
                header: "Available",
                cell: (row: any) => (
                  <span className="font-medium tabular-nums text-text-error-primary">
                    {Number(row.quantity).toLocaleString()}
                  </span>
                ),
              },
              {
                id: "min_stock_threshold",
                header: "Minimum level",
                cell: (row: any) => Number(row.min_stock_threshold).toLocaleString(),
              },
              {
                id: "reorder_quantity",
                header: "Quantity gap",
                cell: (row: any) => (
                  <span className="font-semibold tabular-nums text-text-primary">
                    {Number(row.reorder_quantity).toLocaleString()}
                  </span>
                ),
              },
              {
                id: "status",
                header: "Status",
                cell: () => (
                  <span className="inline-flex rounded-full border border-border-secondary px-2.5 py-1 text-caption-1-medium text-text-error-primary">
                    Replenish
                  </span>
                ),
              },
              {
                id: "actions",
                header: "Action",
                cell: () => (
                  <Link
                    href="/my-work/stock"
                    className="text-body-2-semibold text-accent-600 hover:underline"
                  >
                    Manage stock
                  </Link>
                ),
              },
            ]}
            rows={tableRows}
            rowId={(row: any) => row.id}
            empty={<EmptyState title="No low stock items" body="All medicines are above their minimum stock threshold." />}
          />
        ) : (
          <EmptyState
            title="Inventory levels are healthy"
            body="No medicines currently require replenishment. Low-stock items will appear here automatically."
          />
        )}
      </SectionCard>
    </PharmacyWorkspace>
  );
}
