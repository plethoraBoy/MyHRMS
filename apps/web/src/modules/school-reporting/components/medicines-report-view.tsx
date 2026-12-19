"use client";

import { RiCapsuleLine } from "@/lib/icons";

import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { DataTable } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { useReportMedicines } from "@workspace/api-client/hooks";

function Metric({ label, value, tone }: { label: string; value: number | string; tone?: "danger" }) {
  return (
    <SectionCard bodyClassName="p-4 sm:p-5">
      <p className="text-caption-1-medium text-text-secondary">{label}</p>
      <p
        className={
          tone === "danger"
            ? "mt-1 text-title-1-semibold tabular-nums text-text-error-primary"
            : "mt-1 text-title-1-semibold tabular-nums text-text-primary"
        }
      >
        {value}
      </p>
    </SectionCard>
  );
}

export function MedicinesReportView() {
  const { data, isLoading, isError, refetch } = useReportMedicines();

  const rows = data?.data ?? [];
  const lowStock = rows.filter((row: any) => row.is_low_stock).length;
  const expiring = rows.filter((row: any) => row.expiring_soon).length;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Medicine report"
        description="Stock levels, low-stock flags and expiry risk across the medicine catalogue."
      />

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Metric label="Medicines" value={rows.length.toLocaleString()} />
        <Metric label="Low stock" value={lowStock.toLocaleString()} tone={lowStock > 0 ? "danger" : undefined} />
        <Metric label="Expiring soon" value={expiring.toLocaleString()} tone={expiring > 0 ? "danger" : undefined} />
        <Metric
          label="Total units in stock"
          value={rows
            .reduce((sum: number, row: any) => sum + Number(row.total_stock ?? 0), 0)
            .toLocaleString()}
        />
      </div>

      <DataTable
        aria-label="Medicine report"
        columns={[
          {
            id: "medicine_name",
            isRowHeader: true,
            header: "Medicine",
            cell: (row: any) => (
              <div className="min-w-0">
                <p className="truncate font-medium text-text-primary">{row.medicine_name}</p>
                {row.category ? (
                  <p className="truncate text-caption-1-regular text-text-tertiary">{row.category}</p>
                ) : null}
              </div>
            ),
          },
          {
            id: "total_stock",
            header: "In stock",
            cell: (row: any) => (
              <span className="tabular-nums text-text-primary">{row.total_stock}</span>
            ),
          },
          {
            id: "min_threshold",
            header: "Minimum",
            cell: (row: any) => (
              <span className="tabular-nums text-text-secondary">{row.min_threshold}</span>
            ),
          },
          {
            id: "is_low_stock",
            header: "Stock",
            cell: (row: any) =>
              row.is_low_stock ? (
                <StatusBadge tone="danger">Low stock</StatusBadge>
              ) : (
                <StatusBadge tone="success">Healthy</StatusBadge>
              ),
          },
          {
            id: "expiring_soon",
            header: "Expiry",
            cell: (row: any) =>
              row.expiring_soon ? (
                <StatusBadge tone="warning">Expiring soon</StatusBadge>
              ) : (
                <span className="text-text-tertiary">–</span>
              ),
          },
        ]}
        rows={rows}
        rowId={(row: any) => row.medicine_id}
        isLoading={isLoading}
        error={
          isError ? (
            <ErrorState
              title="Could not load medicine report"
              message="The medicine report request failed. Check your connection and try again."
              retry={
                <Button variant="secondary" size="small" onClick={() => void refetch()}>
                  Try again
                </Button>
              }
            />
          ) : undefined
        }
        empty={
          <EmptyState
            icon={RiCapsuleLine}
            title="No medicine data yet"
            body="Add medicines and stock in the pharmacy section and totals will appear here."
          />
        }
      />
    </div>
  );
}
