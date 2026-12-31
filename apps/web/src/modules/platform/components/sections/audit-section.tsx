"use client";

import { useState } from "react";
import Link from "next/link";
import { RiDownloadLine, RiInboxLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Pagination } from "@workspace/ui/components/base/pagination/pagination";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { api } from "@workspace/api-client/client";
import { usePlatformAuditLogs } from "@workspace/api-client/hooks";

import { useDebouncedValue } from "@/lib/use-debounced-value";

/** Audit explorer: server-side filter (action/actor/date) with pagination + CSV export. */
export function AuditSection({ limit, presetAction = "" }: { limit?: number; presetAction?: string }) {
  const [action, setAction] = useState(presetAction);
  const [actorId, setActorId] = useState("");
  const [from, setFrom] = useState("");
  const [page, setPage] = useState(1);
  const perPage = 50;
  // Applied as you type (debounced) instead of behind a Search button.
  const debouncedAction = useDebouncedValue(action);
  const debouncedActor = useDebouncedValue(actorId);
  const filters = {
    action: debouncedAction.trim() || undefined,
    actor_id: debouncedActor.trim() || undefined,
    from: from ? new Date(from).toISOString() : undefined,
    page,
    per_page: perPage,
  };
  const audit = usePlatformAuditLogs(filters);
  const rows = audit.data?.data ?? [];
  const visible = limit === undefined ? rows : rows.slice(0, limit);
  const compact = limit !== undefined;

  const exportCsv = () => {
    const url = api.platformAuditLogsExportUrl(filters);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "platform-audit.csv";
    anchor.click();
  };

  return (
    <SectionCard
      title="Platform audit"
      description="Privileged platform actions, newest first."
      action={
        !compact ? (
          <Button variant="secondary" size="small" leadingIcon={RiDownloadLine} onClick={exportCsv}>
            Export CSV
          </Button>
        ) : (
          <Link href="/platform/security" className="text-body-2-medium rounded-sm text-text-accent outline-none hover:underline focus-visible:ring-2 focus-visible:ring-border-focus-ring">
            Open explorer
          </Link>
        )
      }
    >
      {!compact && (
        <div className="flex flex-wrap items-end gap-3 border-b border-separator-border px-5 py-4">
          <Input label="Action contains" value={action} onChange={(v) => { setAction(v); setPage(1); }} placeholder="e.g. tenant, invoice, plan" className="min-w-48 flex-1" />
          <Input label="Actor ID (optional)" value={actorId} onChange={(v) => { setActorId(v); setPage(1); }} className="min-w-48 flex-1" />
          <Input label="From" type="date" value={from} onChange={(v) => { setFrom(v); setPage(1); }} />
        </div>
      )}
      {audit.isLoading ? (
        <div className="p-5">
          <Skeleton shape="text" className="h-10 w-full" />
        </div>
      ) : audit.isError ? (
        <ErrorState
          message="Audit history is unavailable"
          retry={
            <Button variant="secondary" size="small" onClick={() => audit.refetch()}>
              Try again
            </Button>
          }
        />
      ) : visible.length === 0 ? (
        <EmptyState icon={RiInboxLine} title="No matching platform activity" />
      ) : (
        <>
          <ul className="divide-y divide-separator-border">
            {visible.map((entry) => (
              <li key={entry.id} className="flex items-center gap-3 px-5 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-2-medium text-text-primary">{entry.action}</p>
                  <p className="truncate text-caption-1-regular text-text-tertiary">
                    {entry.target_type} {entry.target_id ?? ""} · actor {entry.actor_id ?? "—"} · {new Date(entry.created_at).toLocaleString()}
                  </p>
                </div>
              </li>
            ))}
          </ul>
          {!compact && (
            <div className="flex items-center justify-between gap-3 border-t border-separator-border px-5 py-3">
              <span className="text-caption-1-regular text-text-tertiary">Page {page}</span>
              <Pagination
                page={page}
                totalPages={rows.length < perPage ? page : page + 1}
                onChange={setPage}
                aria-label="Audit pages"
                className="w-auto"
              />
            </div>
          )}
        </>
      )}
    </SectionCard>
  );
}
