"use client";

import Link from "next/link";

import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { DataTable } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { useExpiryAlerts } from "@workspace/api-client/hooks";

import { PharmacyMetricGrid, PharmacyTableHeading, PharmacyWorkspace } from "./pharmacy-workspace";

function daysUntilExpiry(value: string): number {
  const expiry = new Date(`${value}T00:00:00`);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.ceil((expiry.getTime() - today.getTime()) / 86_400_000);
}

export function ExpiryAlertsView() {
  const { data, isLoading, isError, refetch } = useExpiryAlerts();
  const rows = data?.data?.expiring ?? [];
  const expiredCount = rows.filter((row: any) => daysUntilExpiry(row.expiry_date) < 0).length;
  const urgentCount = rows.filter((row: any) => {
    const days = daysUntilExpiry(row.expiry_date);
    return days >= 0 && days <= 7;
  }).length;
  const unitsAtRisk = rows.reduce(
    (sum: number, row: any) => sum + Number(row.quantity ?? 0),
    0,
  );

  const tableRows = rows.map((row: any) => ({
    ...row,
    days_remaining: daysUntilExpiry(row.expiry_date),
  }));

  return (
    <PharmacyWorkspace
      title="Expiry alerts"
      description="Monitor batches approaching their expiry date and prioritise safe stock rotation before products become unusable."
      actions={
        <Link
          href="/my-work/stock"
          className="inline-flex h-9 items-center justify-center rounded-lg border border-border-secondary px-3.5 text-body-2-semibold text-text-primary transition-colors hover:bg-background-secondary-hover"
        >
          View batch inventory
        </Link>
      }
    >
      <PharmacyMetricGrid
        items={[
          { label: "Batches to review", value: rows.length, detail: "Batches returned by the expiry alert" },
          { label: "Expired batches", value: expiredCount, detail: "Require immediate quarantine or review" },
          { label: "Expiring in 7 days", value: urgentCount, detail: "Prioritise these batches first" },
          { label: "Units at risk", value: unitsAtRisk.toLocaleString(), detail: "Quantity across the listed batches" },
        ]}
      />

      <SectionCard className="p-5">
        <div className="mb-4">
          <PharmacyTableHeading
            title="Batch expiry register"
            description="Review expiry dates alongside batch references and remaining quantities."
            trailing={
              <span className="text-caption-1-medium tabular-nums text-text-tertiary">
                {rows.length} {rows.length === 1 ? "batch" : "batches"}
              </span>
            }
          />
        </div>

        {isLoading ? (
          <div className="flex h-48 items-center justify-center text-body-2-regular text-text-tertiary">
            Loading expiry alerts…
          </div>
        ) : isError ? (
          <ErrorState
            title="Could not load expiry alerts"
            message="The batch expiry register could not be retrieved. Try again."
            retry={<Button variant="secondary" size="small" onClick={() => void refetch()}>Try again</Button>}
          />
        ) : tableRows.length > 0 ? (
          <DataTable
            aria-label="Medicine batch expiry register"
            columns={[
              {
                id: "medicine_name",
                isRowHeader: true,
                header: "Medicine",
                cell: (row: any) => (
                  <div className="min-w-0">
                    <div className="font-medium text-text-primary">{row.medicine_name}</div>
                    <div className="mt-0.5 text-caption-1-regular text-text-tertiary">
                      Batch {row.batch_number}
                    </div>
                  </div>
                ),
              },
              {
                id: "expiry_date",
                header: "Expiry date",
                cell: (row: any) => row.expiry_date,
              },
              {
                id: "days_remaining",
                header: "Time remaining",
                cell: (row: any) => {
                  const days = Number(row.days_remaining);
                  if (days < 0) {
                    return (
                      <span className="inline-flex rounded-full border border-border-secondary px-2.5 py-1 text-caption-1-medium text-text-error-primary">
                        Expired {Math.abs(days)}d ago
                      </span>
                    );
                  }
                  if (days === 0) {
                    return (
                      <span className="inline-flex rounded-full border border-border-secondary px-2.5 py-1 text-caption-1-medium text-text-error-primary">
                        Expires today
                      </span>
                    );
                  }
                  return (
                    <span className="inline-flex rounded-full border border-border-secondary px-2.5 py-1 text-caption-1-medium text-text-secondary">
                      {days} {days === 1 ? "day" : "days"}
                    </span>
                  );
                },
              },
              {
                id: "quantity",
                header: "Quantity",
                cell: (row: any) => (
                  <span className="font-medium tabular-nums text-text-primary">
                    {Number(row.quantity).toLocaleString()}
                  </span>
                ),
              },
            ]}
            rows={tableRows}
            rowId={(row: any) => row.id}
            empty={<EmptyState title="No expiring batches" body="No batches are currently within the alert window." />}
          />
        ) : (
          <EmptyState
            title="No expiry actions required"
            body="There are no batches in the current expiry alert window. New alerts will appear here as dates approach."
          />
        )}
      </SectionCard>
    </PharmacyWorkspace>
  );
}
