"use client";

import { useQuery } from "@tanstack/react-query";

import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { useReportMedicines } from "@workspace/api-client/hooks";

export function MedicinesReportView() {
  const { data } = useReportMedicines();

  const rows = data?.data ?? [];

  return (
    <div className="space-y-6">
      <PageHeader title="Medicine Report" description="Medicine stock levels, low-stock status, and expiry risk." />

      <SectionCard className="p-5">
        {rows.length > 0 ? (
          <DataTable
            aria-label="Medicine Report"
            columns={[
              { id: "medicine_name", header: "Medicine", cell: (row: any) => row.medicine_name },
              { id: "category", header: "Category", cell: (row: any) => row.category ?? "—" },
              { id: "total_stock", header: "Total Stock", cell: (row: any) => String(row.total_stock) },
              { id: "min_threshold", header: "Min Threshold", cell: (row: any) => String(row.min_threshold) },
              { id: "is_low_stock", header: "Low Stock", cell: (row: any) => String(row.is_low_stock) },
              { id: "expiring_soon", header: "Expiring Soon", cell: (row: any) => String(row.expiring_soon) },
            ]}
            rows={rows}
            rowId={(row: any) => row.medicine_id}
            empty={<EmptyState title="No data" />}
          />
        ) : (
          <EmptyState title="No data" body="No medicine data available." />
        )}
      </SectionCard>
    </div>
  );
}
