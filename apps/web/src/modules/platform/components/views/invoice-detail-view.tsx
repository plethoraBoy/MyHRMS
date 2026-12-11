"use client";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { usePlatformInvoice } from "@workspace/api-client/hooks";

export function InvoiceDetailView({ id }: { id: string }) {
  const invoice = usePlatformInvoice(id);
  const row = invoice.data?.data;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Invoice"
        description={row ? `${row.organisation} - ${row.plan}` : "Invoice details"}
        actions={
          <Button variant="secondary" size="small" onClick={() => history.back()}>
            Back
          </Button>
        }
      />
      <SectionCard title="Details">
        {invoice.isLoading ? (
          <div className="flex flex-col gap-3 p-5"><Skeleton shape="text" className="h-10 w-full" /></div>
        ) : invoice.isError || !row ? (
          <ErrorState message="This invoice could not be loaded." />
        ) : (
          <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2">
            {[
              { label: "Invoice id", value: row.id },
              { label: "Organisation", value: row.organisation },
              { label: "Plan", value: row.plan },
              { label: "Amount", value: `${row.currency} ${row.amount}` },
              { label: "Status", value: row.status },
              { label: "Provider", value: row.provider },
              { label: "Reference", value: row.reference ?? "-" },
              { label: "Created", value: new Date(row.created_at).toLocaleString() },
            ].map((item) => (
              <div key={item.label} className="flex flex-col gap-1">
                <p className="text-caption-1-regular text-text-tertiary">{item.label}</p>
                <p className="truncate text-body-2-medium text-text-primary" dir="auto">{item.value}</p>
              </div>
            ))}
          </div>
        )}
      </SectionCard>
    </div>
  );
}
