"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { api, ApiError } from "@workspace/api-client/client";
import { usePlatformInvoice } from "@workspace/api-client/hooks";

export function InvoiceDetailView({ id }: { id: string }) {
  const invoice = usePlatformInvoice(id);
  const queryClient = useQueryClient();
  const row = invoice.data?.data;
  const [reference, setReference] = useState("");

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ["platform", "invoices"] });

  const recordPayment = useMutation({
    mutationFn: () =>
      api.recordPlatformInvoicePayment(id, {
        amount: row?.amount ?? "",
        currency: row?.currency,
        reference: reference.trim() || undefined,
      }),
    onSuccess: () => {
      toast.success("Payment recorded; invoice marked paid.");
      void invoice.refetch();
      invalidate();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Unable to record payment"),
  });

  const setStatus = useMutation({
    mutationFn: (status: string) => api.updatePlatformInvoiceStatus(id, status),
    onSuccess: () => {
      toast.success("Invoice updated.");
      void invoice.refetch();
      invalidate();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Unable to update invoice"),
  });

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
          <ErrorState message="This invoice could not be loaded." retry={<Button variant="secondary" size="small" onClick={() => invoice.refetch()}>Try again</Button>} />
        ) : (
          <div className="flex flex-col gap-6 p-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {[
                { label: "Invoice ID", value: row.id },
                { label: "Organization", value: row.organisation },
                { label: "Plan", value: row.plan },
                { label: "Amount", value: `${row.currency} ${row.amount}` },
                {
                  label: "Status",
                  value: (
                    <StatusBadge
                      tone={
                        (row.status === "paid"
                          ? "success"
                          : row.status === "failed" || row.status === "overdue"
                            ? "danger"
                            : row.status === "issued"
                              ? "info"
                              : "neutral") as StatusTone
                      }
                    >
                      <span className="capitalize">{row.status}</span>
                    </StatusBadge>
                  ),
                },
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
            {row.status !== "paid" && row.status !== "void" && (
              <div className="flex flex-wrap items-end gap-3 border-t border-separator-border pt-4">
                <Input label="Payment reference (optional)" value={reference} onChange={setReference} placeholder="Bank txn / UPI ref" className="min-w-56 flex-1" />
                <Button variant="primary" size="small" disabled={recordPayment.isPending} onClick={() => recordPayment.mutate()}>
                  Record payment
                </Button>
                <Button variant="secondary" size="small" disabled={setStatus.isPending} onClick={() => setStatus.mutate("issued")}>
                  Mark issued
                </Button>
                <Button
                  variant="danger"
                  size="small"
                  disabled={setStatus.isPending}
                  onClick={() => {
                    if (window.confirm("Void this invoice? This cannot be undone.")) setStatus.mutate("void");
                  }}
                >
                  Void invoice
                </Button>
              </div>
            )}
          </div>
        )}
      </SectionCard>
    </div>
  );
}
