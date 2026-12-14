"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiInboxLine } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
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
      toast.success("Announcement published successfully.");
      queryClient.invalidateQueries({ queryKey: ["platform"] });
    },
    onError: (err) => toastApiError(err, "Unable to publish announcement"),
  });

  return (
    <SectionCard title="Announcements & maintenance" description="Platform-wide notices for every tenant.">
      {announcements.isLoading ? (
        <div className="p-5">
          <Skeleton shape="text" className="h-10 w-full" />
        </div>
      ) : announcements.isError ? (
        <div className="flex flex-col gap-3 p-5">
          <p role="alert" className="text-body-2-medium text-text-error-primary">
            Unable to load announcements.
          </p>
          <div>
            <Button variant="secondary" size="small" onClick={() => void announcements.refetch()}>
              Retry
            </Button>
          </div>
        </div>
      ) : rows.length === 0 ? (
        <EmptyState icon={RiInboxLine} title="No announcements yet" />
      ) : (
        <ul className="divide-y divide-separator-border">
          {rows.slice(0, 10).map((notice) => (
            <li key={notice.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
              <StatusBadge tone={notice.kind === "maintenance" ? "warning" : "info"}>{notice.kind}</StatusBadge>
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
        <Input label="Body" value={form.body} onChange={(value) => setForm((state) => ({ ...state, body: value }))} />
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="small"
            disabled={!form.title.trim() || create.isPending}
            onClick={() => create.mutate()}
          >
            Publish
          </Button>
          <Button
            variant="ghost"
            size="small"
            disabled={create.isPending}
            onClick={() => setForm((state) => ({ ...state, kind: "maintenance" }))}
          >
            Mark as maintenance
          </Button>
        </div>
      </div>
    </SectionCard>
  );
}
