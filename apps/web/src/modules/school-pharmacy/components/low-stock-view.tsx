"use client";

import { useQuery } from "@tanstack/react-query";

import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { useLowStock } from "@workspace/api-client/hooks";

export function LowStockView() {
  const { data } = useLowStock();

  const rows = data?.data?.low_stock ?? [];

  return (
    <div className="space-y-6">
      <PageHeader title="Low Stock Alerts" description="Medicines at or below their minimum stock threshold." />

      <SectionCard className="p-5">
        {rows.length > 0 ? (
          <DataTable
            aria-label="Low Stock"
            columns={[
              { id: "id", header: "Medicine ID", cell: (row: any) => row.id },
              { id: "name", header: "Medicine Name", cell: (row: any) => row.name },
              { id: "min_stock_threshold", header: "Min Threshold", cell: (row: any) => String(row.min_stock_threshold) },
              { id: "quantity", header: "Current Qty", cell: (row: any) => String(row.quantity) },
              { id: "location_name", header: "Location", cell: (row: any) => row.location_name ?? "—" },
            ]}
            rows={rows.map((r: any) => ({ id: r.id, name: r.name, min_stock_threshold: r.min_stock_threshold, quantity: r.quantity, location_name: r.location_name }))}
            rowId={(row: any) => row.id}
            empty={<EmptyState title="No low stock items" />}
          />
        ) : (
          <EmptyState title="No low stock alerts" body="All medicines are above their minimum threshold." />
        )}
      </SectionCard>
    </div>
  );
}
