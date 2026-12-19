"use client";

import Link from "next/link";
import { RiAlertLine, RiInboxLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Chip } from "@workspace/ui/components/base/badges/chip";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { formatDateTime } from "@workspace/shared/format";
import { useApprovalInbox } from "@workspace/api-client/hooks";
import type { ApprovalInboxItem } from "@workspace/api-client/client";

const KIND_ORDER = ["leave", "attendance_correction", "expense"] as const;
const KIND_LABELS: Record<string, string> = {
  leave: "Leave requests",
  attendance_correction: "Attendance corrections",
  expense: "Expense claims",
};

/**
 * Unified inbox of requests waiting on the caller's decision. Every item
 * comes from the owning service's own scoped list endpoint (via the
 * gateway), so the inbox never shows anything the caller may not act on;
 * decisions themselves happen in the owning module.
 */
export function ApprovalsView() {
  const query = useApprovalInbox();
  const items: ApprovalInboxItem[] = query.data?.data.items ?? [];
  const counts: Record<string, number> = query.data?.data.counts ?? {};
  const unavailable: string[] = query.data?.data.unavailable ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Approvals"
        description="Requests waiting on your decision across leave, attendance and expenses."
      />
      {query.isError ? (
        <SectionCard title="Approval inbox" description="Pending requests assigned to you.">
          <ErrorState
            title="Unable to load your approval inbox"
            message="Check your connection and try again."
            retry={
              <Button variant="secondary" size="small" onClick={() => void query.refetch()}>
                Retry
              </Button>
            }
          />
        </SectionCard>
      ) : query.isPending ? (
        <SectionCard title="Approval inbox" description="Pending requests assigned to you.">
          <div className="flex flex-col gap-3 p-5">
            <Skeleton shape="text" className="w-2/3" />
            <Skeleton shape="text" className="w-1/2" />
          </div>
        </SectionCard>
      ) : items.length === 0 ? (
        <SectionCard title="Approval inbox" description="Pending requests assigned to you.">
          <EmptyState
            icon={RiInboxLine}
            title="No approvals waiting"
            body="Requests assigned to you appear here. Decisions happen in each request's own module."
          />
        </SectionCard>
      ) : (
        <>
          {unavailable.length > 0 && (
            <div className="flex items-start gap-3 rounded-2xl border border-separator-border bg-background-secondary-default px-4 py-3">
              <RiAlertLine className="mt-0.5 size-4 shrink-0 text-foreground-icon-tertiary" aria-hidden />
              <p className="text-body-2-regular text-text-secondary">
                Some sources are unavailable right now ({unavailable.join(", ")}). Showing
                everything else that is pending.
              </p>
            </div>
          )}
          {KIND_ORDER.filter((kind) => items.some((item) => item.kind === kind)).map((kind) => {
            const rows = items.filter((item) => item.kind === kind);
            return (
              <SectionCard
                key={kind}
                title={KIND_LABELS[kind] ?? kind}
                action={
                  <Chip variant="subtle" color="yellow">
                    {counts[kind] ?? rows.length} pending
                  </Chip>
                }
              >
                <ul className="divide-y divide-separator-border">
                  {rows.map((item) => (
                    <li key={`${item.kind}:${item.id}`}>
                      <Link
                        href={item.href}
                        className="flex flex-wrap items-baseline justify-between gap-2 px-5 py-3 outline-none hover:bg-background-secondary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                      >
                        <span className="min-w-0">
                          <span className="block text-body-2-medium text-text-primary">{item.title}</span>
                          <span className="block text-caption-1-regular text-text-tertiary">{item.subtitle}</span>
                        </span>
                        {item.created_at && (
                          <span className="text-caption-1-regular text-text-secondary">
                            {formatDateTime(item.created_at)}
                          </span>
                        )}
                      </Link>
                    </li>
                  ))}
                </ul>
              </SectionCard>
            );
          })}
        </>
      )}
    </div>
  );
}
