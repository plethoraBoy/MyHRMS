"use client";

import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RiBuilding2Line } from "@/lib/icons";

import { useState } from "react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Checkbox } from "@workspace/ui/components/base/checkbox/checkbox";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import type { ProductModuleRow, TenantModuleAssignmentRow } from "@workspace/shared/types";
import { api } from "@workspace/api-client/client";
import {
  usePlatformModuleAssignments,
  usePlatformModules,
  usePlatformOrganizations,
} from "@workspace/api-client/hooks";

import { toastApiError } from "../../lib/errors";

type TenantModuleRequestRow = {
  id: string;
  tenant_id: string;
  tenant_slug: string;
  module_code: string;
  kind: "enable" | "upgrade";
  message: string;
  status: "pending" | "approved" | "rejected";
  created_at: string;
};

export function ModulesSection() {
  const queryClient = useQueryClient();
  const modules = usePlatformModules();
  const assignments = usePlatformModuleAssignments();
  const moduleRows: ProductModuleRow[] = modules.data?.data ?? [];
  const assignmentRows: TenantModuleAssignmentRow[] = assignments.data?.data ?? [];
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["platform"] });
  const fail = (err: unknown) => toastApiError(err, "Module request failed");

  const moduleMutation = useMutation({
    mutationFn: ({ code, enabled }: { code: string; enabled: boolean }) =>
      api.setPlatformModuleEnabled(code, enabled),
    onSuccess: () => {
      toast.success("Module availability updated.");
      refresh();
    },
    onError: fail,
  });
  const assignmentMutation = useMutation({
    mutationFn: ({ tenantId, code, enabled }: { tenantId: string; code: string; enabled: boolean }) =>
      api.setPlatformModuleAssignment(tenantId, code, enabled),
    onSuccess: () => {
      toast.success("Tenant module assignment updated.");
      refresh();
    },
    onError: fail,
  });

  return (
    <>
      <SectionCard title="Registry" description="Every product module and its global availability.">
        {modules.isLoading ? (
          <div className="p-5">
            <Skeleton shape="text" className="h-10 w-full" />
          </div>
        ) : modules.isError ? (
          <ErrorState
            message="The module registry could not be loaded."
            retry={
              <Button variant="secondary" size="small" onClick={() => modules.refetch()}>
                Try again
              </Button>
            }
          />
        ) : moduleRows.length === 0 ? (
          <EmptyState icon={RiBuilding2Line} title="No modules registered" body="Modules appear here once the platform catalogue is seeded." />
        ) : (
          <ul className="divide-y divide-separator-border">
            {moduleRows.map((module) => (
              <li key={module.code} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
                <StatusBadge tone={module.enabled ? "success" : "neutral"}>
                  {module.enabled ? "Enabled" : "Disabled"}
                </StatusBadge>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-2-medium text-text-primary">{module.name}</p>
                  <p className="text-caption-1-regular text-text-tertiary">
                    {module.code} - v{module.version} - {module.description}
                  </p>
                </div>
                <Button
                  variant={module.enabled ? "danger" : "ghost"}
                  size="xs"
                  disabled={moduleMutation.isPending}
                  onClick={() => moduleMutation.mutate({ code: module.code, enabled: !module.enabled })}
                >
                  {module.enabled ? "Disable" : "Enable"}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
      <SectionCard title="Tenant assignments" description="Explicit per-tenant module grants on top of the plan.">
        {assignments.isError ? (
          <ErrorState
            message="Tenant assignments could not be loaded."
            retry={
              <Button variant="secondary" size="small" onClick={() => assignments.refetch()}>
                Try again
              </Button>
            }
          />
        ) : assignmentRows.length === 0 ? (
          <EmptyState
            icon={RiBuilding2Line}
            title="No tenant assignments yet"
            body="Assign a module to a tenant below, or from its organization page."
          />
        ) : (
          <ul className="divide-y divide-separator-border">
            {assignmentRows.map((assignment) => (
              <li
                key={`${assignment.tenant_id}-${assignment.module_code}`}
                className="flex flex-wrap items-center gap-3 px-5 py-2.5"
              >
                <StatusBadge tone={assignment.enabled ? "success" : "neutral"}>
                  {assignment.enabled ? "Assigned" : "Revoked"}
                </StatusBadge>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-2-medium text-text-primary">
                    {assignment.organisation} - {assignment.module_code}
                  </p>
                </div>
                <Button
                  variant={assignment.enabled ? "danger" : "ghost"}
                  size="xs"
                  disabled={assignmentMutation.isPending}
                  onClick={() =>
                    assignmentMutation.mutate({
                      tenantId: assignment.tenant_id,
                      code: assignment.module_code,
                      enabled: !assignment.enabled,
                    })
                  }
                >
                  {assignment.enabled ? "Revoke" : "Assign"}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
      <ModuleRequestsSection />
      <BulkAssignmentsSection moduleRows={moduleRows} />
    </>
  );
}

type BulkResult = { tenant_id: string; ok: boolean; error: string | null };

/**
 * Explicit bulk enable/disable of one module for a selected tenant list.
 * The selected tenants are shown before anything is applied, and the API
 * reports each tenant's outcome independently.
 */
function BulkAssignmentsSection({ moduleRows }: { moduleRows: ProductModuleRow[] }) {
  const queryClient = useQueryClient();
  const organizations = usePlatformOrganizations({ per_page: 100 });
  const [code, setCode] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [results, setResults] = useState<BulkResult[] | null>(null);

  const orgs = organizations.data?.data ?? [];
  const nameOf = (id: string) => orgs.find((o) => o.id === id)?.name ?? id;

  const bulk = useMutation({
    mutationFn: (enabled: boolean) => api.bulkSetPlatformModule(code, selected, enabled),
    onSuccess: (res) => {
      setResults(res.data.results);
      toast.success(
        `${res.data.module_code}: ${res.data.succeeded} applied, ${res.data.failed} failed`,
      );
      void queryClient.invalidateQueries({ queryKey: ["platform"] });
    },
    onError: failRequest,
  });

  const confirmBulk = (enabled: boolean) => {
    if (!code) return toast.error("Select a module first");
    if (selected.length === 0) return toast.error("Select at least one tenant");
    const names = selected.map(nameOf).join(", ");
    if (
      window.confirm(
        `${enabled ? "Enable" : "Disable"} ${code} for ${selected.length} ${selected.length === 1 ? "tenant" : "tenants"}?\n${names}`,
      )
    ) {
      setResults(null);
      bulk.mutate(enabled);
    }
  };

  return (
    <SectionCard
      title="Bulk module assignment"
      description="Apply one module to several explicitly selected tenants. Each tenant is validated and reported independently; nothing is enabled globally."
    >
      <div className="flex flex-col gap-4 p-5">
        <div className="max-w-sm">
          <Select label="Module" selectedKey={code} onSelectionChange={(key) => setCode(key as string)} className="w-full">
            <SelectItem id="">Select module</SelectItem>
            {moduleRows.map((m) => (
              <SelectItem key={m.code} id={m.code}>
                {m.name} ({m.code})
              </SelectItem>
            ))}
          </Select>
        </div>
        <div>
          <p className="text-caption-1-semibold text-text-tertiary mb-1">
            Tenants ({selected.length} selected)
          </p>
          {organizations.isLoading ? (
            <Skeleton shape="text" className="h-10 w-full" />
          ) : orgs.length === 0 ? (
            <EmptyState icon={RiBuilding2Line} title="No organizations" />
          ) : (
            <ul className="max-h-56 space-y-1 overflow-y-auto">
              {orgs.map((org) => (
                <li key={org.id}>
                  <Checkbox
                    isSelected={selected.includes(org.id)}
                    onChange={() =>
                      setSelected((prev) =>
                        prev.includes(org.id)
                          ? prev.filter((id) => id !== org.id)
                          : [...prev, org.id],
                      )
                    }
                  >
                    {org.name}
                    <span className="text-text-tertiary">({org.slug})</span>
                  </Checkbox>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex gap-2">
          <Button
            variant="primary"
            size="small"
            disabled={bulk.isPending || !code || selected.length === 0}
            onClick={() => confirmBulk(true)}
          >
            Enable for selected
          </Button>
          <Button
            variant="danger"
            size="small"
            disabled={bulk.isPending || !code || selected.length === 0}
            onClick={() => confirmBulk(false)}
          >
            Disable for selected
          </Button>
        </div>
        {results && (
          <ul className="space-y-1">
            {results.map((r) => (
              <li key={r.tenant_id} className="flex items-center gap-2 text-body-2-regular">
                <StatusBadge tone={r.ok ? "success" : "danger"}>{r.ok ? "Applied" : "Failed"}</StatusBadge>
                <span>{nameOf(r.tenant_id)}</span>
                {r.error && <span className="text-text-error-primary">{r.error}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </SectionCard>
  );
}

function ModuleRequestsSection() {
  const queryClient = useQueryClient();
  const requests = useQuery({
    queryKey: ["platform", "module-requests"],
    queryFn: () => api.platformModuleRequests(),
  });
  const decision = useMutation({
    mutationFn: ({ id, status }: { id: string; status: "approved" | "rejected" }) =>
      api.decideModuleRequest(id, status),
    onSuccess: (_result, input) => {
      toast.success(input.status === "approved" ? "Module request approved." : "Module request rejected.");
      void queryClient.invalidateQueries({ queryKey: ["platform", "module-requests"] });
      void queryClient.invalidateQueries({ queryKey: ["platform", "module-assignments"] });
      void queryClient.invalidateQueries({ queryKey: ["platform", "module-matrix"] });
    },
    onError: failRequest,
  });
  const rows = (requests.data?.data ?? []) as unknown as TenantModuleRequestRow[];

  return (
    <SectionCard title="Tenant module requests" description="Review add-on enablement and subscription upgrade requests submitted by tenant administrators. Approval changes module assignment only; subscription upgrades remain a separate billing decision.">
      {requests.isLoading ? (
        <div className="p-5"><Skeleton shape="text" className="h-10 w-full" /></div>
      ) : requests.isError ? (
        <div className="flex items-center justify-between gap-3 p-5">
          <p role="alert" className="text-body-2-regular text-text-error-primary">Module requests could not be loaded.</p>
          <Button variant="secondary" size="xs" onClick={() => void requests.refetch()}>Retry</Button>
        </div>
      ) : rows.length === 0 ? (
        <EmptyState icon={RiBuilding2Line} title="No module requests" body="Requests from tenant administrators will appear here." />
      ) : (
        <ul className="divide-y divide-separator-border">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-body-2-medium text-text-primary">{row.tenant_slug} · {row.module_code}</p>
                <p className="text-caption-1-regular text-text-tertiary">{row.kind === "upgrade" ? "Subscription upgrade" : "Module enablement"} · {new Date(row.created_at).toLocaleString()}</p>
                {row.message && <p className="mt-1 text-body-2-regular text-text-secondary">{row.message}</p>}
              </div>
              <StatusBadge tone={row.status === "approved" ? "success" : row.status === "rejected" ? "danger" : "warning"}>{row.status}</StatusBadge>
              {row.status === "pending" && (
                <div className="flex items-center gap-2">
                  {row.kind === "upgrade" && (
                    <Link
                      href={"/platform/organizations/" + row.tenant_id}
                      className="rounded-lg px-2 py-1 text-body-2-medium text-text-secondary underline-offset-2 hover:text-text-primary hover:underline"
                    >
                      Review billing
                    </Link>
                  )}
                  <Button
                    variant="danger"
                    size="xs"
                    disabled={decision.isPending}
                    onClick={() => {
                      if (window.confirm(`Reject this module request (${row.kind})?`)) decision.mutate({ id: row.id, status: "rejected" });
                    }}
                  >
                    Reject
                  </Button>
                  <Button variant="primary" size="xs" disabled={decision.isPending} onClick={() => decision.mutate({ id: row.id, status: "approved" })}>
                    {row.kind === "upgrade" ? "Mark reviewed" : "Approve"}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

function failRequest(error: unknown) {
  toastApiError(error, "Unable to update module request");
}
