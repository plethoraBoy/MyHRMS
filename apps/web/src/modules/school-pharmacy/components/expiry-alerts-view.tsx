"use client";

import { useQuery } from "@tanstack/react-query";

import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { useExpiryAlerts } from "@workspace/api-client/hooks";

export function ExpiryAlertsView() {
  const { data, isError, refetch } = useExpiryAlerts();

  const rows = data?.data?.expiring ?? [];

  return (
    <div className="space-y-6">
      <PageHeader title="Expiry Alerts" description="Medicine batches expiring within 30 days." />

      <SectionCard className="p-5">
        {isError ? (
          <ErrorState
            title="Could not load expiry alerts"
            message="The expiry alerts request failed. Try again."
            retry={<Button variant="secondary" size="small" onClick={() => void refetch()}>Try again</Button>}
          />
        ) : rows.length > 0 ? (
          <DataTable
            aria-label="Expiry Alerts"
            columns={[
              { id: "id", header: "Batch ID", cell: (row: any) => row.id },
              { id: "batch_number", header: "Batch Number", cell: (row: any) => row.batch_number },
              { id: "medicine_name", header: "Medicine", cell: (row: any) => row.medicine_name },
              { id: "expiry_date", header: "Expiry Date", cell: (row: any) => row.expiry_date },
              { id: "quantity", header: "Quantity", cell: (row: any) => String(row.quantity) },
            ]}
            rows={rows.map((r: any) => ({ id: r.id, batch_number: r.batch_number, medicine_name: r.medicine_name, expiry_date: r.expiry_date, quantity: r.quantity }))}
            rowId={(row: any) => row.id}
            empty={<EmptyState title="No expiring batches" />}
          />
        ) : (
          <EmptyState title="No expiry alerts" body="No batches expiring within 30 days." />
        )}
      </SectionCard>
    </div>
  );
}
