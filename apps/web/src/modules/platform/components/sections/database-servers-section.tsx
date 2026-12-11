"use client";

import { RiDatabase2Line } from "@remixicon/react";

import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import type { DatabaseServerRow } from "@workspace/shared/types";
import { usePlatformDatabaseServers } from "@workspace/api-client/hooks";

export function DatabaseServersSection() {
  const servers = usePlatformDatabaseServers();
  const rows: DatabaseServerRow[] = servers.data?.data ?? [];

  return (
    <SectionCard title="Database servers" description="One dedicated PostgreSQL server per organization.">
      {servers.isLoading ? (
        <div className="p-5">
          <Skeleton shape="text" className="h-10 w-full" />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState icon={RiDatabase2Line} title="No database servers registered" />
      ) : (
        <ul className="divide-y divide-separator-border">
          {rows.map((server) => (
            <li key={server.tenant_id} className="flex items-center gap-3 px-5 py-2.5">
              <StatusBadge
                tone={server.status === "active" ? "success" : server.status === "failed" ? "danger" : "warning"}
              >
                {server.status}
              </StatusBadge>
              <div className="min-w-0 flex-1">
                <p className="truncate text-body-2-medium text-text-primary">{server.organisation}</p>
                <p className="text-caption-1-regular text-text-tertiary">
                  {server.provider} - {server.host}:{server.port}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
