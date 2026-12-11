"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { api } from "@workspace/api-client/client";
import { usePlatformOrganization, usePlatformOrganizationHealth } from "@workspace/api-client/hooks";

import { toastApiError } from "../../lib/errors";

export function OrganizationDetailView({ id }: { id: string }) {
  const queryClient = useQueryClient();
  const organization = usePlatformOrganization(id);
  const health = usePlatformOrganizationHealth(id);
  const row = organization.data?.data;

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["platform"] });
  const status = useMutation({
    mutationFn: (next: "active" | "suspended") => api.setPlatformOrganizationStatus(id, next),
    onSuccess: refresh,
    onError: (err) => toastApiError(err, "Unable to change status"),
  });
  const migrate = useMutation({
    mutationFn: () => api.migratePlatformTenant(id),
    onSuccess: refresh,
    onError: (err) => toastApiError(err, "Migration failed"),
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={row?.name ?? "Organisation"}
        description={row ? `Workspace ${row.slug}` : "Tenant details"}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="small" onClick={() => history.back()}>
              Back
            </Button>
            {row && (
              <Button
                variant="secondary"
                size="small"
                disabled={migrate.isPending}
                onClick={() => migrate.mutate()}
              >
                {migrate.isPending ? "Migrating..." : "Migrate schema"}
              </Button>
            )}
            {row && (
              <Button
                variant={row.status === "active" ? "danger" : "primary"}
                size="small"
                disabled={status.isPending}
                onClick={() => status.mutate(row.status === "active" ? "suspended" : "active")}
              >
                {row.status === "active" ? "Suspend" : "Activate"}
              </Button>
            )}
          </div>
        }
      />

      <SectionCard title="Tenant">
        {organization.isLoading ? (
          <div className="p-5"><Skeleton shape="text" className="h-10 w-full" /></div>
        ) : organization.isError || !row ? (
          <ErrorState message="This organisation could not be loaded." />
        ) : (
          <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2">
            {[
              { label: "Tenant id", value: row.id },
              { label: "Name", value: row.name },
              { label: "Workspace", value: row.slug },
              { label: "Status", value: row.status },
              { label: "Database", value: row.db_name ?? "not provisioned" },
              { label: "Database status", value: row.db_status ?? "-" },
              { label: "Last error", value: row.last_error ?? "-" },
              { label: "Created", value: new Date(row.created_at).toLocaleString() },
            ].map((item) => (
              <div key={item.label} className="flex flex-col gap-1">
                <p className="text-caption-1-regular text-text-tertiary">{item.label}</p>
                <p className="truncate text-body-2-medium text-text-primary" dir="auto">{item.value}</p>
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      <SectionCard
        title="Database health"
        description="Connectivity probe against the tenant's dedicated server."
      >
        <div className="flex flex-wrap items-center gap-3 p-5">
          {health.isLoading ? (
            <Skeleton shape="text" className="w-40" />
          ) : health.isError || !health.data ? (
            <StatusBadge tone="danger">unreachable</StatusBadge>
          ) : (
            <>
              <StatusBadge tone={health.data.data.healthy ? "success" : "danger"}>
                {health.data.data.healthy ? "healthy" : "unreachable"}
              </StatusBadge>
              <span className="text-body-2-regular text-text-secondary">
                {health.data.data.database} ({health.data.data.status})
              </span>
            </>
          )}
        </div>
      </SectionCard>
    </div>
  );
}
