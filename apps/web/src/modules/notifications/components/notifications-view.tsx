"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiCheckDoubleLine, RiDeleteBinLine, RiNotification3Line } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Chip } from "@workspace/ui/components/base/badges/chip";
import { Input } from "@workspace/ui/components/base/input/input";
import { Textarea } from "@workspace/ui/components/base/textarea/textarea";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalTrigger } from "@workspace/ui/components/base/modal/modal";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { cx } from "@workspace/ui/utils/cx";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { formatDateTime } from "@workspace/shared/format";
import { api, ApiError } from "@workspace/api-client/client";
import { useNotificationTemplates, useNotifications } from "@workspace/api-client/hooks";

import { useAuth } from "@/stores/auth-store";

export function NotificationsView() {
  const queryClient = useQueryClient();
  const notifications = useNotifications({ page: 1, per_page: 50 });
  const items = notifications.data?.data ?? [];
  const unread = items.filter((item) => item.read_at === null).length;

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["notifications"] });
  };

  const markRead = useMutation({
    mutationFn: (id: string) => api.markNotificationRead(id),
    onSuccess: invalidate,
  });

  const markAll = useMutation({
    mutationFn: () => api.markAllNotificationsRead(),
    onSuccess: invalidate,
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Notifications"
        description="Leave approvals and decisions addressed to you."
        actions={
          <Button
            variant="secondary"
            size="small"
            leadingIcon={RiCheckDoubleLine}
            disabled={unread === 0 || markAll.isPending}
            onClick={() => markAll.mutate()}
          >
            Mark all as read
          </Button>
        }
      />

      <SectionCard>
        {notifications.isLoading ? (
          <div className="flex flex-col gap-3 p-5">
            <Skeleton shape="text" className="w-1/2" />
            <Skeleton shape="text" className="w-2/3" />
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            icon={RiNotification3Line}
            title="No notifications"
            body="You will be notified here when a leave request needs your approval or your own request is decided."
          />
        ) : (
          <ul className="divide-y divide-separator-border">
            {items.map((item) => (
              <li
                key={item.id}
                className={cx(
                  "flex items-start gap-3 px-5 py-4",
                  item.read_at === null && "bg-background-secondary-default",
                )}
              >
                <span
                  aria-hidden
                  className={cx(
                    "mt-1.5 size-2 shrink-0 rounded-full",
                    item.read_at === null ? "bg-accent-600" : "bg-foreground-icon-quaternary",
                  )}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-body-2-medium text-text-primary">{item.title}</p>
                    <Chip variant="caption" color="neutral">{item.category}</Chip>
                  </div>
                  <p className="mt-0.5 text-body-2-regular text-text-secondary">{item.body}</p>
                  <p className="mt-1 text-caption-1-regular text-text-tertiary">
                    {formatDateTime(item.created_at)}
                  </p>
                </div>
                {item.read_at === null && (
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={markRead.isPending}
                    onClick={() => markRead.mutate(item.id)}
                  >
                    Mark read
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <NotificationTemplatesPanel />
    </div>
  );
}

function NotificationTemplatesPanel() {
  const user = useAuth((state) => state.user);
  const permissions = user?.permissions ?? [];
  const canManage =
    permissions.includes(PERMISSIONS.notificationManage) || permissions.includes("*");
  const queryClient = useQueryClient();
  const templates = useNotificationTemplates(canManage);

  const [error, setError] = useState<string | null>(null);
  const [key, setKey] = useState("leave.requested");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [preview, setPreview] = useState<string | null>(null);

  const fail = (err: unknown, fallback: string) =>
    setError(err instanceof ApiError ? err.message : fallback);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["notifications", "templates"] });

  const save = useMutation({
    mutationFn: () => api.upsertNotificationTemplate({ template_key: key, title, body }),
    onSuccess: () => { setTitle(""); setBody(""); setError(null); toast.success("Template saved."); refresh(); },
    onError: (err) => fail(err, "Unable to save template"),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.deleteNotificationTemplate(id),
    onSuccess: () => { setError(null); toast.success("Template deleted."); refresh(); },
    onError: (err) => fail(err, "Unable to delete template"),
  });

  const runPreview = useMutation({
    mutationFn: () =>
      api.previewNotificationTemplate({
        title,
        body,
        variables: { days: 3, status: "approved", name: "Ada" },
      }),
    onSuccess: (result) => { setPreview(`${result.data.title}\n${result.data.body}`); setError(null); },
    onError: (err) => fail(err, "Preview failed"),
  });

  if (!canManage) return null;
  const rows = templates.data?.data ?? [];

  return (
    <SectionCard
      title="Notification templates"
      description="Tenant wording per event (e.g. leave.requested). Placeholders like {days} and {status} fill from the event payload; built-in wording is used when no active template exists."
    >
      <div className="flex flex-col gap-4 p-5 pt-0">
        <div className="grid gap-3 md:grid-cols-2">
          <Input label="Event key" value={key} onChange={setKey} placeholder="leave.requested" />
          <Input label="Title" value={title} onChange={setTitle} placeholder="Leave request waiting" />
        </div>
        <Textarea label="Body" value={body} onChange={setBody} rows={3} placeholder="A request of {days} day(s) needs your decision." />
        <div className="flex gap-2">
          <Button variant="primary" size="small" leadingIcon={RiAddLine} disabled={!key.trim() || !title.trim() || !body.trim() || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? "Saving…" : "Save template"}
          </Button>
          <Button variant="secondary" size="small" disabled={!title.trim() || !body.trim() || runPreview.isPending} onClick={() => runPreview.mutate()}>
            Preview
          </Button>
        </div>
        {preview && (
          <pre className="whitespace-pre-wrap rounded-xl bg-background-secondary-default p-3 text-body-2-regular">{preview}</pre>
        )}
        {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
        {rows.length === 0 ? (
          <p className="text-body-2-regular text-text-secondary">No templates yet — built-in wording applies.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {rows.map((row) => (
              <li key={row.id} className="flex items-center justify-between rounded-xl border border-border-primary-default p-3">
                <span className="text-body-2-regular text-text-primary">
                  <strong>{row.template_key}</strong> · {row.title} {row.is_active ? "" : "(inactive)"}
                </span>
                <Button variant="ghost" size="xs" leadingIcon={RiDeleteBinLine} disabled={remove.isPending} onClick={() => remove.mutate(row.id)}>
                  Delete
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </SectionCard>
  );
}
