"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiPriceTag3Line } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalTrigger } from "@workspace/ui/components/base/modal/modal";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { api, ApiError } from "@workspace/api-client/client";

type PlanRow = Record<string, unknown>;

function text(row: PlanRow, key: string): string {
  const value = row[key];
  return value === null || value === undefined ? "—" : String(value);
}

/** Plans catalogue for /platform/billing (create/edit/archive call the real studio APIs). */
export function PlansSection() {
  const queryClient = useQueryClient();
  const plans = useQuery({
    queryKey: ["platform", "plans"],
    queryFn: () => api.studioPlans(),
  });
  const rows = (plans.data?.data ?? []) as PlanRow[];
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<PlanRow | null>(null);
  const [form, setForm] = useState({ code: "", name: "", price_cents: "", currency: "INR", interval: "month" });
  const [error, setError] = useState<string | null>(null);

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ["platform", "plans"] });
  const fail = (err: unknown, fallback: string) => setError(err instanceof ApiError ? err.message : fallback);

  const create = useMutation({
    mutationFn: () =>
      api.studioCreatePlan({
        code: form.code.trim(),
        name: form.name.trim(),
        price_cents: Number(form.price_cents || "0"),
        currency: form.currency.trim().toUpperCase() || "INR",
        interval: form.interval.trim() || "month",
      }),
    onSuccess: () => {
      setCreateOpen(false);
      setForm({ code: "", name: "", price_cents: "", currency: "INR", interval: "month" });
      setError(null);
      toast.success("Plan created.");
      invalidate();
    },
    onError: (err) => fail(err, "Unable to create plan"),
  });

  const saveEdit = useMutation({
    mutationFn: () =>
      api.studioUpdatePlan(String(editing!.code), {
        name: String(editing!.name ?? ""),
        price_cents: Number(editing!.price_cents ?? 0),
        currency: String(editing!.currency ?? "INR"),
        interval: String(editing!.interval ?? "month"),
      }),
    onSuccess: () => {
      setEditing(null);
      setError(null);
      toast.success("Plan updated.");
      invalidate();
    },
    onError: (err) => fail(err, "Unable to update plan"),
  });

  const archive = useMutation({
    mutationFn: (plan: PlanRow) => api.studioUpdatePlan(String(plan.code), { status: "archived" }),
    onSuccess: () => {
      toast.success("Plan archived.");
      invalidate();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Unable to archive plan"),
  });

  const setField = (key: string, value: string) => setForm((s) => ({ ...s, [key]: value }));

  return (
    <SectionCard
      title="Subscription plans"
      description="Catalogue pricing. Archived plans are hidden from new assignments."
      action={
        <ModalTrigger isOpen={createOpen} onOpenChange={setCreateOpen}>
          <Button variant="primary" size="small" leadingIcon={RiAddLine}>
            New plan
          </Button>
          <Modal size="sm" aria-label="Create plan">
            <ModalHeader title="New plan" description="Price is in minor units (paise/cents) as an integer." />
            <ModalBody className="flex flex-col gap-4 py-2">
              <Input label="Code" value={form.code} onChange={(v) => setField("code", v)} placeholder="pro" />
              <Input label="Name" value={form.name} onChange={(v) => setField("name", v)} placeholder="Professional" />
              <Input label="Price (minor units)" inputMode="numeric" value={form.price_cents} onChange={(v) => setField("price_cents", v)} placeholder="149900" />
              <div className="grid grid-cols-2 gap-3">
                <Input label="Currency" value={form.currency} onChange={(v) => setField("currency", v)} />
                <Input label="Interval" value={form.interval} onChange={(v) => setField("interval", v)} hint="month, year, week or day" />
              </div>
              {error && (
                <p role="alert" className="text-body-2-medium text-text-error-primary">
                  {error}
                </p>
              )}
            </ModalBody>
            <ModalFooter>
              <Button variant="primary" disabled={!form.code.trim() || !form.name.trim() || create.isPending} onClick={() => create.mutate()}>
                {create.isPending ? "Creating…" : "Create plan"}
              </Button>
            </ModalFooter>
          </Modal>
        </ModalTrigger>
      }
    >
      <div className="p-5">
        {plans.isLoading ? (
          <Skeleton className="h-24 rounded-2xl" />
        ) : plans.isError ? (
          <ErrorState
            message="Plans are unavailable"
            retry={
              <Button variant="secondary" size="small" onClick={() => plans.refetch()}>
                Try again
              </Button>
            }
          />
        ) : rows.length === 0 ? (
          <EmptyState icon={RiPriceTag3Line} title="No plans yet" body="Create the first plan above to price your modules." />
        ) : (
          <ul className="flex flex-col gap-2">
            {rows.map((plan) => {
              const archived = text(plan, "status") === "archived";
              const isEditing = editing !== null && String(editing.code) === String(plan.code);
              return (
                <li key={String(plan.code)} className="rounded-xl border border-separator-border px-3 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="min-w-0">
                      <span className="block truncate text-body-2-medium text-text-primary">
                        {text(plan, "name")} <span className="text-text-tertiary">({text(plan, "code")})</span>
                      </span>
                      <span className="block text-caption-1-regular text-text-tertiary">
                        {text(plan, "currency")} {text(plan, "price_cents")} minor units / {text(plan, "interval")} · {text(plan, "module_count")} modules
                      </span>
                    </span>
                    <span className="flex items-center gap-2">
                      <StatusBadge tone={archived ? "neutral" : "success"}>
                        <span className="capitalize">{text(plan, "status")}</span>
                      </StatusBadge>
                      {!archived && (
                        <Button variant="secondary" size="xs" onClick={() => setEditing(isEditing ? null : { ...plan })}>
                          {isEditing ? "Close" : "Edit"}
                        </Button>
                      )}
                      {!archived && (
                        <Button
                          variant="danger"
                          size="xs"
                          disabled={archive.isPending}
                          onClick={() => {
                            if (window.confirm(`Archive plan "${plan.name}"?`)) archive.mutate(plan);
                          }}
                        >
                          Archive
                        </Button>
                      )}
                    </span>
                  </div>
                  {isEditing && editing && (
                    <div className="mt-3 flex flex-col gap-3 border-t border-separator-border pt-3">
                      <div className="grid grid-cols-2 gap-3">
                        <Input label="Name" value={String(editing.name ?? "")} onChange={(v) => setEditing({ ...editing, name: v })} />
                        <Input label="Price (minor units)" inputMode="numeric" value={String(editing.price_cents ?? "")} onChange={(v) => setEditing({ ...editing, price_cents: v })} />
                        <Input label="Currency" value={String(editing.currency ?? "")} onChange={(v) => setEditing({ ...editing, currency: v })} />
                        <Input label="Interval" value={String(editing.interval ?? "")} onChange={(v) => setEditing({ ...editing, interval: v })} />
                      </div>
                      {error && (
                        <p role="alert" className="text-body-2-medium text-text-error-primary">
                          {error}
                        </p>
                      )}
                      <div>
                        <Button variant="primary" size="small" disabled={saveEdit.isPending} onClick={() => saveEdit.mutate()}>
                          {saveEdit.isPending ? "Saving…" : "Save plan"}
                        </Button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </SectionCard>
  );
}
