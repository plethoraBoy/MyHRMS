"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Chip } from "@workspace/ui/components/base/badges/chip";
import { Checkbox } from "@workspace/ui/components/base/checkbox/checkbox";
import { Input } from "@workspace/ui/components/base/input/input";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { formatDateTime } from "@workspace/shared/format";
import { api } from "@workspace/api-client/client";
import { useSupportTicket, useSupportTicketComments } from "@workspace/api-client/hooks";

import { toastApiError } from "../../lib/errors";

const STATUS_TONE: Record<string, StatusTone> = {
  open: "info",
  in_progress: "warning",
  pending: "warning",
  resolved: "success",
  closed: "neutral",
};

const PRIORITY_TONE: Record<string, StatusTone> = {
  urgent: "danger",
  high: "warning",
  normal: "neutral",
  low: "neutral",
};

const label = (value: string) => value.replaceAll("_", " ").replace(/^./, (char) => char.toUpperCase());

export function SupportTicketDetailView({ id }: { id: string }) {
  const queryClient = useQueryClient();
  const ticket = useSupportTicket(id);
  const comments = useSupportTicketComments(id);
  const row = ticket.data?.data;
  const commentRows = comments.data?.data ?? [];
  const [comment, setComment] = useState("");
  const [internal, setInternal] = useState(false);
  const [assignee, setAssignee] = useState<string | null>(null);

  const update = useMutation({
    mutationFn: (status: string) => api.updateSupportTicket(id, { status }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["platform"] }),
    onError: (err) => toastApiError(err, "Unable to update ticket"),
  });
  const addComment = useMutation({
    mutationFn: () => api.addSupportComment(id, { body: comment, internal }),
    onSuccess: () => {
      setComment("");
      setInternal(false);
      queryClient.invalidateQueries({ queryKey: ["platform", "support-comments", id] });
    },
    onError: (err) => toastApiError(err, "Unable to post comment"),
  });
  const assign = useMutation({
    mutationFn: (next: string | null) => api.updateSupportTicket(id, { assignee: next }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["platform"] });
      setAssignee(null);
    },
    onError: (err) => toastApiError(err, "Unable to assign ticket"),
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={row?.title ?? "Support ticket"}
        description={row ? `${row.organisation ?? "Platform"} · ${row.category}` : "Ticket details"}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="small" onClick={() => history.back()}>
              Back
            </Button>
            {row && row.status !== "resolved" && row.status !== "closed" && (
              <Button variant="primary" size="small" disabled={update.isPending} onClick={() => update.mutate("resolved")}>
                Resolve
              </Button>
            )}
            {row && (row.status === "resolved" || row.status === "closed") && (
              <Button variant="secondary" size="small" disabled={update.isPending} onClick={() => update.mutate("open")}>
                Reopen
              </Button>
            )}
          </div>
        }
      />

      <SectionCard title="Ticket">
        {ticket.isLoading ? (
          <div className="p-5"><Skeleton shape="text" className="h-10 w-full" /></div>
        ) : ticket.isError || !row ? (
          <ErrorState message="This ticket could not be loaded." />
        ) : (
          <div className="flex flex-col gap-5 p-5">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge tone={STATUS_TONE[row.status] ?? "neutral"}>{label(row.status)}</StatusBadge>
              <StatusBadge tone={PRIORITY_TONE[row.priority] ?? "neutral"}>{label(row.priority)} priority</StatusBadge>
              {row.sla_due_at && (
                <span className="text-caption-1-regular text-text-tertiary">
                  SLA due {formatDateTime(row.sla_due_at)}
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {[
                { label: "Assignee", value: row.assignee ?? "Unassigned" },
                { label: "Category", value: row.category },
                { label: "Created", value: formatDateTime(row.created_at) },
              ].map((item) => (
                <div key={item.label} className="flex flex-col gap-1">
                  <p className="text-caption-1-regular text-text-tertiary">{item.label}</p>
                  <p className="truncate text-body-2-medium text-text-primary">{item.value}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </SectionCard>

      <SectionCard title="Comments" description="Internal notes are visible only in the platform console.">
        <div className="flex flex-col gap-3 p-5">
          {comments.isLoading ? (
            <Skeleton shape="text" className="w-2/3" />
          ) : comments.isError ? (
            <ErrorState
              message="Comments could not be loaded."
              retry={
                <Button variant="secondary" size="small" onClick={() => comments.refetch()}>
                  Try again
                </Button>
              }
            />
          ) : commentRows.length === 0 ? (
            <p className="text-body-2-regular text-text-secondary">No comments yet. Reply below to start the thread.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {commentRows.map((item) => (
                <li key={item.id} className="rounded-xl border border-border-button-default p-3">
                  <p className="text-body-2-regular text-text-primary">{item.body}</p>
                  <p className="mt-1 flex flex-wrap items-center gap-2 text-caption-1-regular text-text-tertiary">
                    <span>{item.author}</span>
                    <span aria-hidden>·</span>
                    <span>{formatDateTime(item.created_at)}</span>
                    {item.internal && (
                      <Chip variant="caption" color="yellow">
                        Internal
                      </Chip>
                    )}
                  </p>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-end gap-2">
            <Input label="Add a comment" value={comment} onChange={setComment} className="min-w-64 flex-1" />
            <Checkbox isSelected={internal} onChange={setInternal}>
              Internal note
            </Checkbox>
            <Button
              variant="secondary"
              size="small"
              disabled={!comment.trim() || addComment.isPending}
              onClick={() => addComment.mutate()}
            >
              {addComment.isPending ? "Posting…" : "Post comment"}
            </Button>
          </div>
          <div className="flex flex-wrap items-end gap-2 border-t border-separator-border pt-3">
            <Input
              label="Assign to (email or name)"
              value={assignee ?? ""}
              onChange={setAssignee}
              placeholder={row?.assignee ?? "Unassigned"}
              className="min-w-56 flex-1"
            />
            <Button
              variant="primary"
              size="small"
              disabled={assign.isPending || !(assignee ?? "").trim()}
              onClick={() => assign.mutate((assignee ?? "").trim())}
            >
              Assign
            </Button>
            {row?.assignee && (
              <Button variant="ghost" size="small" disabled={assign.isPending} onClick={() => assign.mutate(null)}>
                Unassign
              </Button>
            )}
          </div>
        </div>
      </SectionCard>
    </div>
  );
}
