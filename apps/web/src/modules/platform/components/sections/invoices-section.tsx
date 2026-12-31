"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiDownloadLine, RiInboxLine } from "@/lib/icons";
import { detailHref } from "@/lib/native-target";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import type { InvoiceRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { usePlatformInvoices, usePlatformOrganizations } from "@workspace/api-client/hooks";

const EMPTY_INVOICE = { tenant_id: "", plan: "standard", amount: "", currency: "INR", status: "issued" };

export function InvoicesSection() {
  const queryClient = useQueryClient();
  const invoices = usePlatformInvoices();
  const organizations = usePlatformOrganizations();
  const rows: InvoiceRow[] = invoices.data?.data ?? [];
  const orgs = (organizations.data?.data ?? []).filter((org) => org.slug !== "platform");
  const [form, setForm] = useState(EMPTY_INVOICE);
  const [error, setError] = useState<string | null>(null);

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ["platform"] });

  const create = useMutation({
    mutationFn: () => api.createPlatformInvoice({ ...form, amount: form.amount.trim() }),
    onSuccess: () => {
      setForm(EMPTY_INVOICE);
      setError(null);
      toast.success("Invoice created.");
      invalidate();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create invoice"),
  });

  const markPaid = useMutation({
    mutationFn: (invoice: InvoiceRow) =>
      api.recordPlatformInvoicePayment(invoice.id, { amount: invoice.amount, currency: invoice.currency }),
    onSuccess: () => {
      toast.success("Payment recorded; invoice marked paid.");
      invalidate();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Unable to record payment"),
  });

  const setStatus = useMutation({
    mutationFn: (vars: { id: string; status: string }) => api.updatePlatformInvoiceStatus(vars.id, vars.status),
    onSuccess: () => {
      toast.success("Invoice updated.");
      invalidate();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Unable to update invoice"),
  });

  const exportCsv = () => {
    const header = "organisation,plan,amount,currency,status,provider,reference,created_at\n";
    const body = rows
      .map((r) =>
        [r.organisation, r.plan, r.amount, r.currency, r.status, r.provider, r.reference ?? "", r.created_at]
          .map((v) => `"${String(v).replaceAll('"', "'")}"`)
          .join(","),
      )
      .join("\n");
    const url = URL.createObjectURL(new Blob([header + body], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "invoices.csv";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <SectionCard
      title="Invoices"
      description="Manual billing ledger until a payment provider is configured. Amounts stay in exact decimals."
      action={
        <Button variant="secondary" size="small" leadingIcon={RiDownloadLine} disabled={rows.length === 0} onClick={exportCsv}>
          Export CSV
        </Button>
      }
    >
      {invoices.isLoading ? (
        <div className="p-5">
          <Skeleton shape="text" className="h-10 w-full" />
        </div>
      ) : invoices.isError ? (
        <ErrorState
          message="Invoices are unavailable"
          retry={
            <Button variant="secondary" size="small" onClick={() => invoices.refetch()}>
              Try again
            </Button>
          }
        />
      ) : rows.length === 0 ? (
        <EmptyState icon={RiInboxLine} title="No invoices yet" body="Create one below to start the billing ledger." />
      ) : (
        <ul className="divide-y divide-separator-border">
          {rows.map((invoice) => (
            <li key={invoice.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
              <StatusBadge
                tone={
                  invoice.status === "paid"
                    ? "success"
                    : invoice.status === "failed" || invoice.status === "overdue"
                      ? "danger"
                      : invoice.status === "issued"
                        ? "info"
                        : invoice.status === "void" || invoice.status === "draft"
                          ? "neutral"
                          : "warning"
                }
              >
                <span className="capitalize">{invoice.status}</span>
              </StatusBadge>
              <div className="min-w-0 flex-1">
                <Link href={detailHref("/platform/billing/invoices", invoice.id)} className="block truncate text-body-2-medium text-text-primary hover:underline">
                  {invoice.organisation}
                </Link>
                <p className="text-caption-1-regular text-text-tertiary">
                  {invoice.plan} · {invoice.currency} {invoice.amount} · {invoice.provider}
                </p>
              </div>
              {invoice.status !== "paid" && invoice.status !== "void" && (
                <span className="flex gap-2">
                  <Button variant="primary" size="xs" disabled={markPaid.isPending} onClick={() => markPaid.mutate(invoice)}>
                    Record payment
                  </Button>
                  <Button
                    variant="danger"
                    size="xs"
                    disabled={setStatus.isPending}
                    onClick={() => {
                      if (window.confirm(`Void invoice for ${invoice.organisation} (${invoice.amount} ${invoice.currency})? This cannot be undone.`)) {
                        setStatus.mutate({ id: invoice.id, status: "void" });
                      }
                    }}
                  >
                    Void
                  </Button>
                </span>
              )}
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
        <Select
          label="Organization"
          selectedKey={form.tenant_id || null}
          onSelectionChange={(key) => setForm((s) => ({ ...s, tenant_id: key ? String(key) : "" }))}
        >
          {orgs.map((org) => (
            <SelectItem key={org.id} id={org.id}>
              {org.name}
            </SelectItem>
          ))}
        </Select>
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
