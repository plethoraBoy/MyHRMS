"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiInboxLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Checkbox } from "@workspace/ui/components/base/checkbox/checkbox";
import { Input } from "@workspace/ui/components/base/input/input";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { Textarea } from "@workspace/ui/components/base/textarea/textarea";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import type { AnnouncementRow } from "@workspace/shared/types";
import { api } from "@workspace/api-client/client";
import { usePlatformAnnouncements } from "@workspace/api-client/hooks";

import { toastApiError } from "../../lib/errors";

const EMPTY = { title: "", body: "", kind: "announcement" };

export function AnnouncementsSection() {
  const queryClient = useQueryClient();
  const announcements = usePlatformAnnouncements();
  const rows: AnnouncementRow[] = announcements.data?.data ?? [];
  const [form, setForm] = useState(EMPTY);

  const create = useMutation({
    mutationFn: () => api.createPlatformAnnouncement(form),
    onSuccess: () => {
      setForm(EMPTY);
      toast.success("Announcement published.");
      queryClient.invalidateQueries({ queryKey: ["platform"] });
    },
    onError: (err) => toastApiError(err, "Unable to publish announcement"),
  });

  return (
    <SectionCard title="Announcements and maintenance" description="Platform-wide notices for every tenant.">
      {announcements.isLoading ? (
        <div className="p-5">
          <Skeleton shape="text" className="h-10 w-full" />
        </div>
      ) : announcements.isError ? (
        <ErrorState
          message="Announcements could not be loaded."
          retry={
            <Button variant="secondary" size="small" onClick={() => void announcements.refetch()}>
              Try again
            </Button>
          }
        />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={RiInboxLine}
          title="No announcements yet"
          body="Publish one below to show it in every tenant workspace."
        />
      ) : (
        <ul className="divide-y divide-separator-border">
          {rows.slice(0, 10).map((notice) => (
            <li key={notice.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
              <StatusBadge tone={notice.kind === "maintenance" ? "warning" : "info"}>
                <span className="capitalize">{notice.kind}</span>
              </StatusBadge>
              <div className="min-w-0 flex-1">
                <p className="truncate text-body-2-medium text-text-primary">{notice.title}</p>
                {notice.body && <p className="text-caption-1-regular text-text-tertiary">{notice.body}</p>}
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-3 border-t border-separator-border p-5">
        <Input
          label="Announcement title"
          value={form.title}
          onChange={(value) => setForm((state) => ({ ...state, title: value }))}
        />
        <Textarea
          label="Body"
          rows={3}
          value={form.body}
          onChange={(value) => setForm((state) => ({ ...state, body: value }))}
        />
        <div className="flex flex-wrap items-center gap-3">
          <Checkbox
            isSelected={form.kind === "maintenance"}
            onChange={(checked) =>
              setForm((state) => ({ ...state, kind: checked ? "maintenance" : "announcement" }))
            }
          >
            Maintenance notice
          </Checkbox>
          <Button
            variant="primary"
            size="small"
            className="ms-auto"
            disabled={!form.title.trim() || create.isPending}
            onClick={() => create.mutate()}
          >
            {create.isPending ? "Publishing…" : "Publish"}
          </Button>
        </div>
      </div>
    </SectionCard>
  );
}
