"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiBuilding2Line } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@workspace/ui/components/base/modal/modal";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import type { SubscriptionRow } from "@workspace/shared/types";
import { api } from "@workspace/api-client/client";
import { usePlatformSubscriptions } from "@workspace/api-client/hooks";

import { toastApiError } from "../../lib/errors";

export function SubscriptionsSection() {
  const queryClient = useQueryClient();
  const subscriptions = usePlatformSubscriptions();
  const rows: SubscriptionRow[] = subscriptions.data?.data ?? [];
  const [edit, setEdit] = useState<{ tenantId: string; organization: string; plan: string; status: string } | null>(
    null,
  );
  const fail = (err: unknown) => toastApiError(err, "Subscription request failed");
  const save = useMutation({
    mutationFn: () => api.setPlatformSubscription(edit!.tenantId, { plan: edit!.plan, status: edit!.status }),
    onSuccess: () => {
      toast.success("Subscription updated successfully.");
      setEdit(null);
      queryClient.invalidateQueries({ queryKey: ["platform"] });
    },
    onError: fail,
  });

  return (
    <SectionCard title="Subscriptions" description="Plan and lifecycle status per organization.">
      {subscriptions.isLoading ? (
        <div className="p-5">
          <Skeleton shape="text" className="h-10 w-full" />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState icon={RiBuilding2Line} title="No subscriptions assigned" />
      ) : (
        <ul className="divide-y divide-separator-border">
          {rows.map((subscription) => (
            <li key={subscription.tenant_id} className="flex items-center gap-3 px-5 py-2.5">
              <StatusBadge
                tone={subscription.status === "active" ? "success" : subscription.status === "trial" ? "info" : "warning"}
              >
                {subscription.status}
              </StatusBadge>
              <div className="min-w-0 flex-1">
                <p className="truncate text-body-2-medium text-text-primary">{subscription.organisation}</p>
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
          description="Plan and lifecycle status for this organization."
        />
        <ModalBody className="flex flex-col gap-4 py-2">
          <Input label="Plan" value={edit?.plan ?? ""} onChange={(v) => setEdit((s) => (s ? { ...s, plan: v } : s))} />
          <Select
            label="Status"
            selectedKey={edit?.status ?? "active"}
            onSelectionChange={(key) => setEdit((s) => (s ? { ...s, status: String(key) } : s))}
          >
            {["active", "trial", "suspended", "expired"].map((status) => (
              <SelectItem key={status} id={status} textValue={status}>
                {status}
              </SelectItem>
            ))}
          </Select>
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
