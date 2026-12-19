"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiApps2Line } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { api, ApiError } from "@workspace/api-client/client";
import { useTenantModules } from "@workspace/api-client/hooks";

type ModuleRow = {
  code: string;
  name: string;
  description: string;
  category: string;
  version: string;
  lifecycle: string;
  global_enabled: boolean;
  in_plan: boolean;
  assignment: boolean | null;
  effective: boolean;
  dependencies: string[];
};

type FeatureRow = {
  code: string;
  module_code: string;
  name: string;
  status: string;
  effective: boolean;
  tenant_override: boolean | null;
};

function statusOf(row: ModuleRow): { label: string; tone: StatusTone } {
  if (!row.global_enabled || !["published", "active", "deployed"].includes(row.lifecycle)) {
    return { label: "Platform disabled", tone: "neutral" };
  }
  if (row.effective) return { label: "Enabled", tone: "success" };
  if (row.assignment === false) return { label: "Suspended by platform", tone: "warning" };
  if (row.in_plan) return { label: "Dependency missing", tone: "danger" };
  return { label: "Not in plan", tone: "warning" };
}

export function TenantModulesView() {
  const queryClient = useQueryClient();
  const query = useTenantModules();
  const [error, setError] = useState<string | null>(null);
  const modules = (query.data?.data.modules ?? []) as unknown as ModuleRow[];
  const features = (query.data?.data.features ?? []) as unknown as FeatureRow[];
  const plan = query.data?.data.plan ?? null;

  const request = useMutation({
    mutationFn: (input: { module_code: string; kind: "enable" | "upgrade" }) =>
      api.createTenantModuleRequest({
        module_code: input.module_code,
        kind: input.kind,
        message:
          input.kind === "upgrade"
            ? "Requesting a subscription upgrade to include this module."
            : "Requesting enablement of this add-on module.",
      }),
    onSuccess: () => {
      setError(null);
      toast.success("Request sent to MyHRMSAdmin.");
      void queryClient.invalidateQueries({ queryKey: ["tenant", "modules"] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to send request"),
  });

  const columns: DataTableColumn<ModuleRow>[] = [
    {
      id: "name",
      header: "Module",
      isRowHeader: true,
      cell: (row) => (
        <span>
          <span className="block text-body-2-medium text-text-primary">{row.name}</span>
          <span className="block text-caption-1-regular text-text-secondary">{row.description}</span>
        </span>
      ),
    },
    { id: "category", header: "Category", cell: (row) => row.category },
    { id: "version", header: "Version", cell: (row) => row.version },
    {
      id: "plan",
      header: "In plan",
      cell: (row) => <StatusBadge tone={row.in_plan ? "success" : "neutral"}>{row.in_plan ? "Included" : "Not included"}</StatusBadge>,
    },
    {
      id: "status",
      header: "Effective status",
      cell: (row) => {
        const status = statusOf(row);
        return <StatusBadge tone={status.tone}>{status.label}</StatusBadge>;
      },
    },
    {
      id: "deps",
      header: "Dependencies",
      cell: (row) => (row.dependencies.length > 0 ? row.dependencies.join(", ") : "—"),
    },
    {
      id: "actions",
      header: "",
      cell: (row) => {
        if (row.effective) return <span className="text-caption-1-regular text-text-tertiary">Active</span>;
        if (!row.global_enabled || !["published", "active", "deployed"].includes(row.lifecycle)) {
          return <span className="text-caption-1-regular text-text-tertiary">Unavailable</span>;
        }
        return (
          <Button
            variant="ghost"
            size="xs"
            disabled={request.isPending}
            onClick={() => request.mutate({ module_code: row.code, kind: row.in_plan ? "enable" : "upgrade" })}
          >
            {row.in_plan ? "Request enable" : "Request upgrade"}
          </Button>
        );
      },
    },
  ];

  const featureColumns: DataTableColumn<FeatureRow>[] = [
    { id: "name", header: "Feature", isRowHeader: true, cell: (row) => row.name },
    { id: "module", header: "Module", cell: (row) => row.module_code },
    {
      id: "status",
      header: "Effective",
      cell: (row) => <StatusBadge tone={row.effective ? "success" : "neutral"}>{row.effective ? "On" : "Off"}</StatusBadge>,
    },
    {
      id: "override",
      header: "Tenant override",
      cell: (row) => (row.tenant_override === null ? "—" : row.tenant_override ? "Forced on" : "Forced off"),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Modules and add-ons"
        description={`Modules available to your organization${plan ? ` on the ${plan} plan` : " (no active subscription plan)"}. Platform enablement decides access; requests go to MyHRMSAdmin.`}
      />
      {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}

      <section className="flex flex-col gap-3">
        <div className="min-w-0">
          <h2 className="text-title-3-semibold text-text-primary">Modules</h2>
          <p className="mt-0.5 text-body-2-regular text-text-secondary">
            What your plan includes, and what can be requested as an add-on.
          </p>
        </div>
      <DataTable
        aria-label="Organization modules"
        columns={columns}
        rows={modules}
        rowId={(row) => row.code}
        isLoading={query.isLoading}
        empty={query.isError ? <ErrorState message={query.error instanceof ApiError ? query.error.message : "Modules could not be loaded."} retry={<Button variant="secondary" size="xs" onClick={() => void query.refetch()}>Retry</Button>} /> : <EmptyState icon={RiApps2Line} title="No modules" body="The module catalogue is empty for this workspace." />}
      />
      </section>

      <section className="flex flex-col gap-3">
        <div className="min-w-0">
          <h2 className="text-title-3-semibold text-text-primary">Features</h2>
          <p className="mt-0.5 text-body-2-regular text-text-secondary">
            Feature-level entitlements and any tenant overrides.
          </p>
        </div>
      <DataTable
        aria-label="Features"
        columns={featureColumns}
        rows={features}
        rowId={(row) => row.code}
        isLoading={query.isLoading}
        empty={query.isError ? <ErrorState message="Feature entitlements could not be loaded." retry={<Button variant="secondary" size="xs" onClick={() => void query.refetch()}>Retry</Button>} /> : <EmptyState icon={RiApps2Line} title="No features" body="Feature-level entitlements will appear here." />}
      />
      </section>
    </div>
  );
}
