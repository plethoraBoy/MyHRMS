"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiInboxLine } from "@/lib/icons";
import { detailHref } from "@/lib/native-target";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { api, ApiError } from "@workspace/api-client/client";
import { usePlatformOrganizations, useSupportTickets } from "@workspace/api-client/hooks";

import { toastApiError } from "../../lib/errors";

export function SupportTicketsSection() {
  const queryClient = useQueryClient();
  const tickets = useSupportTickets();
  const organizations = usePlatformOrganizations();
  const rows = tickets.data?.data ?? [];
  const orgs = (organizations.data?.data ?? []).filter((org) => org.slug !== "platform");
  const [form, setForm] = useState({ tenant_id: "", title: "", description: "", priority: "normal", category: "general" });
  const [error, setError] = useState<string | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["platform"] });
  const fail = (err: unknown) => toastApiError(err, "Support request failed");

  const create = useMutation({
    mutationFn: () =>
      api.createSupportTicket({
        tenant_id: form.tenant_id || null,
        title: form.title.trim(),
        description: form.description.trim(),
        priority: form.priority,
        category: form.category.trim() || "general",
      }),
    onSuccess: () => {
      setForm({ tenant_id: "", title: "", description: "", priority: "normal", category: "general" });
      setError(null);
      toast.success("Ticket created.");
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create ticket"),
  });
  const resolve = useMutation({
    mutationFn: (id: string) => api.updateSupportTicket(id, { status: "resolved" }),
    onSuccess: refresh,
    onError: fail,
  });

  return (
    <SectionCard title="Support tickets" description="Tenant issues tracked by the platform team. Open a ticket for comments, assignment and internal notes.">
      {tickets.isLoading ? (
        <div className="flex flex-col gap-3 p-5">
          <Skeleton shape="text" className="h-10 w-full" />
        </div>
      ) : tickets.isError ? (
        <ErrorState
          message="Support tickets are unavailable"
          retry={
            <Button variant="secondary" size="small" onClick={() => tickets.refetch()}>
              Try again
            </Button>
          }
        />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={RiInboxLine}
          title="No support tickets yet"
          body="Create one below to track a tenant issue to resolution."
        />
      ) : (
        <ul className="divide-y divide-separator-border">
          {rows.map((ticket) => (
            <li key={ticket.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
              <StatusBadge
                tone={
                  ticket.status === "closed" || ticket.status === "resolved"
                    ? "success"
                    : ticket.priority === "urgent"
                      ? "danger"
                      : "warning"
                }
              >
                <span className="capitalize">{ticket.status}</span>
              </StatusBadge>
              <div className="min-w-0 flex-1">
                <Link href={detailHref("/platform/support/tickets", ticket.id)} className="block truncate text-body-2-medium text-text-primary hover:underline">
                  {ticket.title}
                </Link>
                <p className="text-caption-1-regular text-text-tertiary">
                  {ticket.organisation ?? "Platform"} · {ticket.category} · {ticket.priority}
                  {ticket.assignee ? ` · ${ticket.assignee}` : " · Unassigned"}
                </p>
              </div>
              {ticket.status !== "closed" && ticket.status !== "resolved" && (
                <Button variant="ghost" size="xs" disabled={resolve.isPending} onClick={() => resolve.mutate(ticket.id)}>
                  Resolve
                </Button>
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
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Select label="Organization (optional)" selectedKey={form.tenant_id || null} onSelectionChange={(key) => setForm((s) => ({ ...s, tenant_id: key ? String(key) : "" }))}>
            {orgs.map((org) => (
              <SelectItem key={org.id} id={org.id}>
                {org.name}
              </SelectItem>
            ))}
          </Select>
          <Select label="Priority" selectedKey={form.priority} onSelectionChange={(key) => key && setForm((s) => ({ ...s, priority: String(key) }))}>
            {["low", "normal", "high", "urgent"].map((p) => (
              <SelectItem key={p} id={p}>
                <span className="capitalize">{p}</span>
              </SelectItem>
            ))}
          </Select>
        </div>
        <Input label="New ticket title" value={form.title} onChange={(v) => setForm((s) => ({ ...s, title: v }))} />
        <Input label="Description" value={form.description} onChange={(v) => setForm((s) => ({ ...s, description: v }))} />
        <div>
          <Button variant="primary" size="small" disabled={!form.title.trim() || create.isPending} onClick={() => create.mutate()}>
            {create.isPending ? "Creating..." : "Create ticket"}
          </Button>
        </div>
      </div>
    </SectionCard>
  );
}
