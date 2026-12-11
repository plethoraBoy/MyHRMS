"use client";

import { RiRefreshLine } from "@remixicon/react";

import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { usePlatformMigrationRuns } from "@workspace/api-client/hooks";

export function MigrationsSection({ limit }: { limit?: number }) {
  const migrations = usePlatformMigrationRuns();
  const rows = migrations.data?.data ?? [];
  const visible = limit === undefined ? rows : rows.slice(0, limit);

  return (
    <SectionCard title="Tenant migrations" description="Schema version per tenant migration run.">
      {migrations.isLoading ? (
        <div className="p-5">
          <Skeleton shape="text" className="h-10 w-full" />
        </div>
      ) : visible.length === 0 ? (
        <EmptyState icon={RiRefreshLine} title="No migration runs yet" />
      ) : (
        <ul className="divide-y divide-separator-border">
          {visible.map((run) => (
            <li key={run.id} className="flex items-center gap-3 px-5 py-2.5">
              <StatusBadge
                tone={run.status === "succeeded" ? "success" : run.status === "failed" ? "danger" : "warning"}
              >
                {run.status}
              </StatusBadge>
              <div className="min-w-0 flex-1">
                <p className="truncate text-body-2-medium text-text-primary">{run.organisation}</p>
                <p className="text-caption-1-regular text-text-tertiary">
                  {run.from_version ?? "?"} to {run.to_version ?? "?"}
                  {run.error ? ` - ${run.error}` : ""}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
