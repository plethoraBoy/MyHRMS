"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiInboxLine } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import type { InvoiceRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { usePlatformInvoices } from "@workspace/api-client/hooks";

const EMPTY_INVOICE = { tenant_id: "", plan: "standard", amount: "", currency: "INR", status: "issued" };

export function InvoicesSection() {
  const queryClient = useQueryClient();
  const invoices = usePlatformInvoices();
  const rows: InvoiceRow[] = invoices.data?.data ?? [];
  const [form, setForm] = useState(EMPTY_INVOICE);
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () => api.createPlatformInvoice({ ...form, amount: form.amount.trim() }),
    onSuccess: () => {
      setForm(EMPTY_INVOICE);
      setError(null);
      toast.success("Invoice created successfully.");
      queryClient.invalidateQueries({ queryKey: ["platform"] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create invoice"),
  });

  return (
    <SectionCard
      title="Invoices"
      description="Manual billing ledger until a payment provider is configured. Amounts stay in exact decimals."
    >
      {invoices.isLoading ? (
        <div className="p-5">
          <Skeleton shape="text" className="h-10 w-full" />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState icon={RiInboxLine} title="No invoices yet" />
      ) : (
        <ul className="divide-y divide-separator-border">
          {rows.map((invoice) => (
            <li key={invoice.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
              <StatusBadge tone={invoice.status === "paid" ? "success" : invoice.status === "failed" ? "danger" : "warning"}>
                {invoice.status}
              </StatusBadge>
              <div className="min-w-0 flex-1">
                <p className="truncate text-body-2-medium text-text-primary">{invoice.organisation}</p>
                <p className="text-caption-1-regular text-text-tertiary">
                  {invoice.plan} - {invoice.currency} {invoice.amount} - {invoice.provider}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-3 border-t border-separator-border p-5">
        {error && (
          <p role="alert" className="text-body-2-medium text-text-error-primary">
            {error}
          </p>
        )}
        <Input
          label="Tenant id"
          value={form.tenant_id}
          onChange={(v) => setForm((s) => ({ ...s, tenant_id: v }))}
          placeholder="Tenant UUID"
        />
        <Input label="Plan" value={form.plan} onChange={(v) => setForm((s) => ({ ...s, plan: v }))} />
        <Input
          label="Amount"
          inputMode="decimal"
          value={form.amount}
          onChange={(v) => setForm((s) => ({ ...s, amount: v }))}
          placeholder="1499.00"
        />
        <div>
          <Button
            variant="primary"
            size="small"
            disabled={create.isPending || !form.tenant_id.trim() || !form.amount.trim()}
            onClick={() => create.mutate()}
          >
            {create.isPending ? "Creating..." : "Create invoice"}
          </Button>
        </div>
      </div>
    </SectionCard>
  );
}
