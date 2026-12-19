"use client";

import { useQuery } from "@tanstack/react-query";
import { RiDatabase2Line } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { api } from "@workspace/api-client/client";

export function BillingUsageView() {
  const usage = useQuery({
    queryKey: ["platform", "usage-all"],
    queryFn: () => api.platformUsage(),
  });
  const rows = usage.data?.data ?? [];
  const totalBytes = rows.reduce((sum, r) => sum + (r.database_size_bytes ?? 0), 0);
  const totalConns = rows.reduce((sum, r) => sum + (r.connections ?? 0), 0);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Usage and consumption"
        description="Live database size and connection usage per tenant database."
      />
      <SectionCard
        title="Tenant usage"
        description={`${rows.length} tenant databases · ${(totalBytes / 1024 / 1024).toFixed(1)} MB total · ${totalConns} live connections`}
      >
        <div className="p-5">
          {usage.isLoading ? (
            <Skeleton className="h-32 rounded-2xl" />
          ) : usage.isError ? (
            <ErrorState
              message="Usage could not be loaded."
              retry={
                <Button variant="secondary" size="small" onClick={() => usage.refetch()}>
                  Try again
                </Button>
              }
            />
          ) : rows.length === 0 ? (
            <EmptyState icon={RiDatabase2Line} title="No tenant databases yet" body="Usage appears here once tenants are provisioned." />
          ) : (
            <ul className="flex flex-col gap-2">
              {rows.map((row) => (
                <li key={row.tenant_slug} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-separator-border px-3 py-2">
                  <span className="min-w-0">
                    <span className="block truncate text-body-2-medium text-text-primary">{row.tenant_name}</span>
                    <span className="block text-caption-1-regular text-text-tertiary">
                      {row.reachable
                        ? `${((row.database_size_bytes ?? 0) / 1024 / 1024).toFixed(1)} MB · ${row.connections ?? 0} connections`
                        : "Database unreachable"}
                    </span>
                  </span>
                  <StatusBadge tone={row.reachable ? "success" : "danger"}>
                    {row.reachable ? "Reachable" : "Unreachable"}
                  </StatusBadge>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SectionCard>
    </div>
  );
}
