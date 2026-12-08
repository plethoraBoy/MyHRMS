"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiCheckDoubleLine, RiNotification3Line } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Chip } from "@workspace/ui/components/base/badges/chip";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { cx } from "@workspace/ui/utils/cx";
import { formatDateTime } from "@workspace/shared/format";
import { api } from "@workspace/api-client/client";
import { useNotifications } from "@workspace/api-client/hooks";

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
    </div>
  );
}
