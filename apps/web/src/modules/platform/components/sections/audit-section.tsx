"use client";

import { RiInboxLine } from "@remixicon/react";

import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { usePlatformAuditLogs } from "@workspace/api-client/hooks";

export function AuditSection({ limit }: { limit?: number }) {
  const audit = usePlatformAuditLogs();
  const rows = audit.data?.data ?? [];
  const visible = limit === undefined ? rows : rows.slice(0, limit);

  return (
    <SectionCard title="Platform audit" description="Privileged platform actions, newest first.">
      {audit.isLoading ? (
        <div className="p-5">
          <Skeleton shape="text" className="h-10 w-full" />
        </div>
      ) : visible.length === 0 ? (
        <EmptyState icon={RiInboxLine} title="No platform activity yet" />
      ) : (
        <ul className="divide-y divide-separator-border">
          {visible.map((entry) => (
            <li key={entry.id} className="flex items-center gap-3 px-5 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-body-2-medium text-text-primary">{entry.action}</p>
                <p className="text-caption-1-regular text-text-tertiary">
                  {entry.target_type} {entry.target_id ?? ""} - {new Date(entry.created_at).toLocaleString()}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
