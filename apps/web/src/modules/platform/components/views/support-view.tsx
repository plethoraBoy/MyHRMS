"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiInboxLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import type { SupportAccessGrantRow } from "@workspace/shared/types";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { api, ApiError } from "@workspace/api-client/client";
import { usePlatformOrganizations, useSupportAccessGrants } from "@workspace/api-client/hooks";

import { toastApiError } from "../../lib/errors";
import { SupportTicketsSection } from "../sections/support-tickets-section";

export function SupportView() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Support" description="Tenant support tickets and internal notes." />
      <SupportTicketsSection />
    </div>
  );
}

export function SupportAccessGrantsView() {
  const queryClient = useQueryClient();
  const grants = useSupportAccessGrants();
  const organizations = usePlatformOrganizations();
  const orgs = (organizations.data?.data ?? []).filter((org) => org.slug !== "platform");
  const rows: SupportAccessGrantRow[] = grants.data?.data ?? [];
  const [tenantId, setTenantId] = useState("");
  const [reason, setReason] = useState("");
  const [minutes, setMinutes] = useState("60");
  const [error, setError] = useState<string | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["platform"] });
  const fail = (err: unknown) => toastApiError(err, "Support access request failed");

  const create = useMutation({
    mutationFn: () =>
      api.createSupportAccessGrant({
        tenant_id: tenantId.trim(),
        reason: reason.trim(),
        expires_in_minutes: Number(minutes),
      }),
    onSuccess: () => {
      setTenantId("");
      setReason("");
      setError(null);
      toast.success("Support access granted.");
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create grant"),
  });

  const revoke = useMutation({
    mutationFn: (id: string) => api.revokeSupportAccessGrant(id),
    onSuccess: () => {
      toast.success("Support access revoked.");
      refresh();
    },
    onError: fail,
  });

  const active = (grant: SupportAccessGrantRow) => !grant.revoked_at && new Date(grant.expires_at).getTime() > Date.now();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Support access grants"
        description="Time-limited, reason-based access to a tenant for support work."
      />
      <SectionCard
        title="Grants"
        description="Expired or revoked grants are dead immediately; there is no implicit tenant access for platform users."
      >
        {grants.isLoading ? (
          <div className="p-5">
            <Skeleton shape="text" className="h-10 w-full" />
          </div>
        ) : grants.isError ? (
          <ErrorState
            message="Support access grants could not be loaded."
            retry={
              <Button variant="secondary" size="small" onClick={() => grants.refetch()}>
                Try again
              </Button>
            }
          />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={RiInboxLine}
            title="No support access grants yet"
            body="Create one below to give a support engineer time-limited access to a tenant."
          />
        ) : (
          <ul className="divide-y divide-separator-border">
            {rows.map((grant) => (
              <li key={grant.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
                <StatusBadge tone={active(grant) ? "success" : "neutral"}>
                  {grant.revoked_at ? "Revoked" : active(grant) ? "Active" : "Expired"}
                </StatusBadge>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-2-medium text-text-primary">
                    {grant.organisation} - {grant.reason}
                  </p>
                  <p className="text-caption-1-regular text-text-tertiary">
                    Scopes: {grant.scopes.join(", ") || "tickets.view"} · Until{" "}
                    {new Date(grant.expires_at).toLocaleString()}
                  </p>
                </div>
                {active(grant) && (
                  <Button
                    variant="danger"
                    size="xs"
                    disabled={revoke.isPending}
                    onClick={() => {
                      if (window.confirm(`Revoke access grant for ${grant.organisation}?`)) revoke.mutate(grant.id);
                    }}
                  >
                    Revoke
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
          <Select label="Organization" selectedKey={tenantId || null} onSelectionChange={(key) => setTenantId(key ? String(key) : "")}>
            {orgs.map((org) => (
              <SelectItem key={org.id} id={org.id}>
                {org.name}
              </SelectItem>
            ))}
          </Select>
          <Input
            label="Reason (required)"
            value={reason}
            onChange={setReason}
            placeholder="Investigating payroll approval failure"
          />
          <Input label="Duration (minutes, 5-1440)" inputMode="numeric" value={minutes} onChange={setMinutes} />
          <div>
            <Button
              variant="primary"
              size="small"
              disabled={!tenantId || !reason.trim() || create.isPending}
              onClick={() => create.mutate()}
            >
              {create.isPending ? "Granting..." : "Grant support access"}
            </Button>
          </div>
        </div>
      </SectionCard>
    </div>
  );
}
