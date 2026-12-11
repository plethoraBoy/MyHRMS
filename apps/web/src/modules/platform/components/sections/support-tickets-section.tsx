"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiInboxLine } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { api, ApiError } from "@workspace/api-client/client";
import { useSupportTicketComments, useSupportTickets } from "@workspace/api-client/hooks";

import { toastApiError } from "../../lib/errors";

const EMPTY_TICKET = { title: "", description: "", priority: "normal", category: "general" };

export function SupportTicketsSection() {
  const queryClient = useQueryClient();
  const tickets = useSupportTickets();
  const rows = tickets.data?.data ?? [];
  const [form, setForm] = useState(EMPTY_TICKET);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const comments = useSupportTicketComments(selectedId);
  const commentRows = comments.data?.data ?? [];
  const [commentText, setCommentText] = useState("");
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["platform"] });
  const fail = (err: unknown) => toastApiError(err, "Support request failed");

  const create = useMutation({
    mutationFn: () => api.createSupportTicket(form),
    onSuccess: () => {
      setForm(EMPTY_TICKET);
      setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create ticket"),
  });
  const resolve = useMutation({
    mutationFn: (id: string) => api.updateSupportTicket(id, { status: "resolved" }),
    onSuccess: refresh,
    onError: fail,
  });
  const addComment = useMutation({
    mutationFn: () => api.addSupportComment(selectedId as string, { body: commentText, internal: false }),
    onSuccess: () => {
      setCommentText("");
      queryClient.invalidateQueries({ queryKey: ["platform", "support-comments", selectedId] });
    },
    onError: fail,
  });

  return (
    <SectionCard title="Support tickets" description="Tenant issues tracked by the platform team.">
      {tickets.isLoading ? (
        <div className="flex flex-col gap-3 p-5">
          <Skeleton shape="text" className="h-10 w-full" />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState icon={RiInboxLine} title="No support tickets yet" />
      ) : (
        <ul className="divide-y divide-separator-border">
          {rows.map((ticket) => (
            <li key={ticket.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
              <StatusBadge
                tone={
                  ticket.status === "closed" || ticket.status === "resolved"
                    ? "success"
                    : ticket.priority === "urgent"
                      ? "danger"
                      : "warning"
                }
              >
                {ticket.status}
              </StatusBadge>
              <div className="min-w-0 flex-1">
                <p className="truncate text-body-2-medium text-text-primary">{ticket.title}</p>
                <p className="text-caption-1-regular text-text-tertiary">
                  {ticket.organisation ?? "Platform"} - {ticket.category} - {ticket.priority}
                  {ticket.assignee ? ` - ${ticket.assignee}` : ""}
                </p>
              </div>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => setSelectedId(selectedId === ticket.id ? null : ticket.id)}
              >
                {selectedId === ticket.id ? "Hide" : "Comments"}
              </Button>
              <Link
                href={`/platform/support/tickets/${ticket.id}`}
                className="rounded-lg px-2 py-1 text-body-2-medium text-text-secondary underline-offset-2 outline-none hover:text-text-primary hover:underline focus-visible:ring-2 focus-visible:ring-border-focus-ring"
              >
                Open
              </Link>
              {ticket.status !== "closed" && (
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={resolve.isPending}
                  onClick={() => resolve.mutate(ticket.id)}
                >
                  Resolve
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {selectedId && (
        <div className="flex flex-col gap-3 border-t border-separator-border p-5">
          <p className="text-body-2-medium text-text-primary">Comments</p>
          {comments.isLoading ? (
            <Skeleton shape="text" className="w-2/3" />
          ) : commentRows.length === 0 ? (
            <p className="text-body-2-regular text-text-secondary">No comments yet.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {commentRows.map((comment) => (
                <li key={comment.id} className="rounded-xl border border-border-button-default p-3">
                  <p className="text-body-2-regular text-text-primary">{comment.body}</p>
                  <p className="text-caption-1-regular text-text-tertiary">
                    {comment.author} - {new Date(comment.created_at).toLocaleString()}
                    {comment.internal ? " - internal" : ""}
                  </p>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-end gap-2">
            <Input label="Add a comment" value={commentText} onChange={setCommentText} className="min-w-64 flex-1" />
            <Button
              variant="secondary"
              size="small"
              disabled={!commentText.trim() || addComment.isPending}
              onClick={() => addComment.mutate()}
            >
              Post
            </Button>
          </div>
        </div>
      )}
      <div className="flex flex-col gap-3 border-t border-separator-border p-5">
        {error && (
          <p role="alert" className="text-body-2-medium text-text-error-primary">
            {error}
          </p>
        )}
        <Input label="New ticket title" value={form.title} onChange={(v) => setForm((s) => ({ ...s, title: v }))} />
        <Input
          label="Description"
          value={form.description}
          onChange={(v) => setForm((s) => ({ ...s, description: v }))}
        />
        <div>
          <Button
            variant="primary"
            size="small"
            disabled={!form.title.trim() || create.isPending}
            onClick={() => create.mutate()}
          >
            {create.isPending ? "Creating..." : "Create ticket"}
          </Button>
        </div>
      </div>
    </SectionCard>
  );
}
