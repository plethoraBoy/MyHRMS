"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiBuilding2Line } from "@/lib/icons";
import { detailHref } from "@/lib/native-target";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Checkbox } from "@workspace/ui/components/base/checkbox/checkbox";
import { Input } from "@workspace/ui/components/base/input/input";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@workspace/ui/components/base/modal/modal";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import type { SubscriptionRow } from "@workspace/shared/types";
import { api } from "@workspace/api-client/client";
import { usePlatformSubscriptions } from "@workspace/api-client/hooks";

import { toastApiError } from "../../lib/errors";

interface EditState {
  tenantId: string;
  organization: string;
  plan: string;
  status: string;
  trialEndsAt: string;
  periodEndsAt: string;
  cancelAtPeriodEnd: boolean;
}

function toLocalDateInput(value?: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function SubscriptionsSection() {
  const queryClient = useQueryClient();
  const subscriptions = usePlatformSubscriptions();
  const rows: SubscriptionRow[] = subscriptions.data?.data ?? [];
  const [edit, setEdit] = useState<EditState | null>(null);
  const fail = (err: unknown) => toastApiError(err, "Subscription request failed");
  const save = useMutation({
    mutationFn: () =>
      api.setPlatformSubscription(edit!.tenantId, {
        plan: edit!.plan.trim(),
        status: edit!.status,
        trial_ends_at: edit!.status === "trial" && edit!.trialEndsAt ? `${edit!.trialEndsAt}T23:59:59` : undefined,
        period_ends_at: edit!.periodEndsAt ? `${edit!.periodEndsAt}T23:59:59` : undefined,
        cancel_at_period_end: edit!.cancelAtPeriodEnd,
      }),
    onSuccess: () => {
      toast.success("Subscription updated. Entitlements re-evaluate immediately.");
      setEdit(null);
      queryClient.invalidateQueries({ queryKey: ["platform"] });
    },
    onError: fail,
  });

  const patch = (next: Partial<EditState>) => setEdit((s) => (s ? { ...s, ...next } : s));

  return (
    <SectionCard title="Subscriptions" description="Plan and lifecycle status per organization.">
      {subscriptions.isLoading ? (
        <div className="p-5">
          <Skeleton shape="text" className="h-10 w-full" />
        </div>
      ) : subscriptions.isError ? (
        <ErrorState
          message="Subscriptions are unavailable"
          retry={
            <Button variant="secondary" size="small" onClick={() => subscriptions.refetch()}>
              Try again
            </Button>
          }
        />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={RiBuilding2Line}
          title="No subscriptions assigned"
          body="Assign a plan from an organization's Subscription tab."
        />
      ) : (
        <ul className="divide-y divide-separator-border">
          {rows.map((subscription) => (
            <li key={subscription.tenant_id} className="flex items-center gap-3 px-5 py-2.5">
              <StatusBadge
                tone={
                  subscription.status === "active"
                    ? "success"
                    : subscription.status === "trial"
                      ? "info"
                      : subscription.status === "past_due"
                        ? "danger"
                        : subscription.status === "cancelled" || subscription.status === "expired"
                          ? "neutral"
                          : "warning"
                }
              >
                <span className="capitalize">{subscription.status}</span>
              </StatusBadge>
              <div className="min-w-0 flex-1">
                <Link href={detailHref("/platform/organizations", subscription.tenant_id)} className="block truncate text-body-2-medium text-text-primary hover:underline">
                  {subscription.organisation}
                </Link>
                <p className="text-caption-1-regular text-text-tertiary">Plan: {subscription.plan}</p>
              </div>
              <Button
                variant="ghost"
                size="xs"
                onClick={() =>
                  setEdit({
                    tenantId: subscription.tenant_id,
                    organization: subscription.organisation,
                    plan: subscription.plan,
                    status: subscription.status,
                    trialEndsAt: toLocalDateInput(subscription.trial_ends_at),
                    periodEndsAt: toLocalDateInput(subscription.period_ends_at),
                    cancelAtPeriodEnd: subscription.cancel_at_period_end ?? false,
                  })
                }
              >
                Manage
              </Button>
            </li>
          ))}
        </ul>
      )}

      <Modal size="sm" isOpen={edit !== null} onOpenChange={(open) => !open && setEdit(null)}>
        <ModalHeader
          title={edit?.organization ?? "Subscription"}
          description="Plan, status and period for this organization. Leaving limits untouched preserves them."
        />
        <ModalBody className="flex flex-col gap-4 py-2">
          <Input label="Plan code" value={edit?.plan ?? ""} onChange={(v) => patch({ plan: v })} hint="Must match an active catalogue plan (e.g. standard, professional)." />
          <Select
            label="Status"
            selectedKey={edit?.status ?? "active"}
            onSelectionChange={(key) => patch({ status: String(key) })}
          >
            {["active", "trial", "suspended", "expired", "cancelled", "past_due"].map((status) => (
              <SelectItem key={status} id={status} textValue={status}>
                <span className="capitalize">{status}</span>
              </SelectItem>
            ))}
          </Select>
          {edit?.status === "trial" && (
            <Input label="Trial ends" type="date" value={edit?.trialEndsAt ?? ""} onChange={(v) => patch({ trialEndsAt: v })} />
          )}
          <Input label="Period ends (renewal)" type="date" value={edit?.periodEndsAt ?? ""} onChange={(v) => patch({ periodEndsAt: v })} />
          <Checkbox isSelected={edit?.cancelAtPeriodEnd ?? false} onChange={(v) => patch({ cancelAtPeriodEnd: v })}>
            Cancel at period end
          </Checkbox>
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" size="small" onClick={() => setEdit(null)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="small"
            disabled={save.isPending || !edit?.plan.trim()}
            onClick={() => save.mutate()}
          >
            {save.isPending ? "Saving..." : "Save"}
          </Button>
        </ModalFooter>
      </Modal>
    </SectionCard>
  );
}
