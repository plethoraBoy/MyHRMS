"use client";

import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Chip } from "@workspace/ui/components/base/badges/chip";
import { Input } from "@workspace/ui/components/base/input/input";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { SegmentedControl, SegmentedControlItem } from "@workspace/ui/components/base/segmented-control/segmented-control";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { Switch } from "@workspace/ui/components/base/switch/switch";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import type { NotificationChannelPrefs, NotificationPreferences } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { useNotificationPreferences } from "@workspace/api-client/hooks";

import { useAuth } from "@/stores/auth-store";

type Channel = keyof NotificationChannelPrefs;
const CHANNELS: { key: Channel; label: string }[] = [
  { key: "email", label: "Email" },
  { key: "push", label: "Push" },
  { key: "slack", label: "Slack" },
];

interface Row {
  key: string;
  title: string;
  description: string;
  locked?: boolean;
}

const GROUPS: { title: string; rows: Row[] }[] = [
  {
    title: "Workspace",
    rows: [
      { key: "member_joined", title: "New member joins", description: "Someone accepts an invite to this workspace." },
      { key: "role_changed", title: "Role changes", description: "A member's role changes, including yours." },
    ],
  },
  {
    title: "Billing",
    rows: [
      { key: "invoice_paid", title: "Invoice paid", description: "A receipt for every paid invoice." },
      { key: "payment_failed", title: "Payment failed", description: "The card on file is declined." },
      { key: "usage_80", title: "Usage reaches 80%", description: "Workspace usage passes 80% of this cycle's limit." },
    ],
  },
  {
    title: "Requests",
    rows: [
      { key: "leave_approval", title: "Leave needs your approval", description: "A leave request is waiting for your decision." },
      { key: "leave_decided", title: "Leave decided", description: "Your leave request is approved or declined." },
      { key: "ticket_mentioned", title: "Mentions", description: "Someone mentions you in a ticket or comment." },
      { key: "ticket_assigned", title: "Assigned to you", description: "A ticket is assigned to you." },
      { key: "ticket_comment", title: "Comments on your tickets", description: "New replies on tickets you created." },
    ],
  },
  {
    title: "Security",
    rows: [
      { key: "new_signin", title: "New sign-in", description: "Your account signs in on a new device. Always emailed.", locked: true },
      { key: "api_key_created", title: "API key created", description: "Someone creates an API key for the workspace." },
    ],
  },
];

const DEFAULT_CHANNEL: NotificationChannelPrefs = { email: true, push: true, slack: false };
const LOCKED_CHANNEL: NotificationChannelPrefs = { email: true, push: false, slack: false };

function withDefaults(stored: Partial<NotificationPreferences> | undefined): NotificationPreferences {
  const channels: Record<string, NotificationChannelPrefs> = {};
  for (const group of GROUPS) {
    for (const row of group.rows) {
      const saved = stored?.channels?.[row.key];
      channels[row.key] = row.locked
        ? LOCKED_CHANNEL
        : {
            email: saved?.email ?? DEFAULT_CHANNEL.email,
            push: saved?.push ?? DEFAULT_CHANNEL.push,
            slack: saved?.slack ?? DEFAULT_CHANNEL.slack,
          };
    }
  }
  return {
    channels,
    digest: stored?.digest ?? "off",
    quiet_hours_enabled: stored?.quiet_hours_enabled ?? false,
    quiet_hours_start: stored?.quiet_hours_start ?? "22:00",
    quiet_hours_end: stored?.quiet_hours_end ?? "08:00",
    desktop_notifications: stored?.desktop_notifications ?? true,
    notification_sound: stored?.notification_sound ?? "chime",
  };
}

export function NotificationsPanel() {
  const user = useAuth((state) => state.user);
  const queryClient = useQueryClient();
  const query = useNotificationPreferences();
  const [prefs, setPrefs] = useState<NotificationPreferences | null>(null);

  useEffect(() => {
    if (prefs === null && query.data) setPrefs(withDefaults(query.data.data));
  }, [prefs, query.data]);

  const save = useMutation({
    mutationFn: (next: NotificationPreferences) => api.updateNotificationPreferences(next),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["notifications", "preferences"] }),
    onError: (err) => {
      toast.error(err instanceof ApiError ? err.message : "Unable to save notification preferences");
      // Drop the optimistic draft so the switches re-hydrate from the server
      // instead of showing a value that was never saved.
      setPrefs(null);
      void queryClient.invalidateQueries({ queryKey: ["notifications", "preferences"] });
    },
  });

  const update = (next: NotificationPreferences) => {
    setPrefs(next);
    save.mutate(next);
  };

  if (query.isError && !prefs) {
    return (
      <SectionCard title="Channels" description="Choose where each kind of update reaches you.">
        <div className="flex flex-col gap-3 p-5">
          <p role="alert" className="text-body-2-medium text-text-error-primary">
            Unable to load your notification preferences.
          </p>
          <div>
            <Button variant="secondary" size="small" onClick={() => void query.refetch()}>
              Retry
            </Button>
          </div>
        </div>
      </SectionCard>
    );
  }

  if (!prefs) {
    return (
      <SectionCard title="Channels" description="Choose where each kind of update reaches you.">
        <div className="p-5">
          <Skeleton shape="text" className="w-2/3" />
        </div>
      </SectionCard>
    );
  }

  const allRows = GROUPS.flatMap((g) => g.rows);
  const total = allRows.length * CHANNELS.length;
  const on = allRows.reduce(
    (count, row) => count + CHANNELS.filter((c) => prefs.channels[row.key]?.[c.key]).length,
    0,
  );

  const setChannel = (row: Row, channel: Channel, value: boolean) =>
    update({
      ...prefs,
      channels: { ...prefs.channels, [row.key]: { ...prefs.channels[row.key], [channel]: value } },
    });

  return (
    <div className="flex flex-col gap-4">
      <SectionCard
        title="Channels"
        description="Choose where each kind of update reaches you. In-app notifications are always delivered."
        action={
          <Chip variant="subtle" color="neutral">
            {on} of {total} turned on
          </Chip>
        }
      >
        {/* shortcut: email/push/Slack senders do not exist yet, so these toggles only persist prefs; wire dispatch when a mailer lands. */}
        <div className="overflow-x-auto p-5">
          <div className="min-w-[560px]">
            <div className="grid grid-cols-[1fr_repeat(3,88px)] items-center gap-3 border-b border-separator-border pb-2">
              <span className="text-caption-1-semibold text-text-tertiary">Notification</span>
              {CHANNELS.map((c) => (
                <span key={c.key} className="text-center text-caption-1-semibold text-text-tertiary">
                  {c.label}
                </span>
              ))}
            </div>
            {GROUPS.map((group) => (
              <div key={group.title}>
                <p className="pt-4 pb-1 text-caption-1-semibold text-text-tertiary">{group.title}</p>
                <ul className="divide-y divide-separator-border">
                  {group.rows.map((row) => (
                    <li key={row.key} className="grid grid-cols-[1fr_repeat(3,88px)] items-center gap-3 py-3">
                      <div className="min-w-0">
                        <p className="text-body-2-medium text-text-primary">{row.title}</p>
                        <p className="text-caption-1-regular text-text-tertiary">{row.description}</p>
                      </div>
                      {CHANNELS.map((c) => (
                        <span key={c.key} className="flex justify-center">
                          <Switch
                            size="sm"
                            aria-label={`${row.title}: ${c.label}`}
                            isSelected={prefs.channels[row.key]?.[c.key] ?? false}
                            isDisabled={row.locked}
                            onChange={(value) => setChannel(row, c.key, value)}
                          />
                        </span>
                      ))}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
        <div className="mx-5 mb-5 rounded-xl bg-background-secondary-default px-3 py-2 text-caption-1-regular text-text-tertiary">
          Email, push and Slack delivery are not connected yet. These choices are saved for when a
          provider is connected.
        </div>
      </SectionCard>

      <SectionCard title="Destinations" description="The inbox, Slack channel and devices behind each column.">
        <ul className="divide-y divide-separator-border px-5">
          <li className="flex flex-wrap items-baseline justify-between gap-2 py-3">
            <div>
              <p className="text-body-2-medium text-text-primary">Email</p>
              <p className="text-caption-1-regular text-text-tertiary">Your account email.</p>
            </div>
            <p className="text-body-2-regular text-text-secondary" dir="ltr">
              {user?.email ?? "-"}
            </p>
          </li>
          <li className="flex flex-wrap items-baseline justify-between gap-2 py-3">
            <div>
              <p className="text-body-2-medium text-text-primary">Slack</p>
              <p className="text-caption-1-regular text-text-tertiary">
                Not connected. Connect Slack in Integrations first.
              </p>
            </div>
            <Chip variant="subtle" color="neutral">
              Not connected
            </Chip>
          </li>
          <li className="flex flex-wrap items-baseline justify-between gap-2 py-3">
            <div>
              <p className="text-body-2-medium text-text-primary">Push</p>
              <p className="text-caption-1-regular text-text-tertiary">
                Not connected. Push delivery is not set up on this workspace.
              </p>
            </div>
            <Chip variant="subtle" color="neutral">
              Not connected
            </Chip>
          </li>
        </ul>
      </SectionCard>

      <SectionCard title="Delivery" description="How often updates arrive, and when they stay quiet.">
        <div className="flex flex-col gap-5 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-body-2-medium text-text-primary">Digest</p>
              <p className="text-caption-1-regular text-text-tertiary">One email each morning with the day&apos;s updates.</p>
            </div>
            <SegmentedControl
              aria-label="Digest frequency"
              selectedKeys={[prefs.digest]}
              onSelectionChange={(keys) => update({ ...prefs, digest: String([...keys][0] ?? "off") as NotificationPreferences["digest"] })}
            >
              <SegmentedControlItem id="off">Off</SegmentedControlItem>
              <SegmentedControlItem id="daily">Daily</SegmentedControlItem>
              <SegmentedControlItem id="weekly">Weekly</SegmentedControlItem>
            </SegmentedControl>
          </div>

          <div className="flex flex-col gap-3 border-t border-separator-border pt-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-body-2-medium text-text-primary">Quiet hours</p>
                <p className="text-caption-1-regular text-text-tertiary">
                  Push and Slack wait until morning. Email still arrives. Every day, in your time zone.
                </p>
              </div>
              <Switch
                size="sm"
                aria-label="Quiet hours"
                isSelected={prefs.quiet_hours_enabled}
                onChange={(value) => update({ ...prefs, quiet_hours_enabled: value })}
              />
            </div>
            {prefs.quiet_hours_enabled && (
              <div className="flex flex-wrap items-end gap-3">
                <Input
                  label="From"
                  type="time"
                  value={prefs.quiet_hours_start}
                  onChange={(value) => update({ ...prefs, quiet_hours_start: value })}
                  className="w-40"
                />
                <Input
                  label="To"
                  type="time"
                  value={prefs.quiet_hours_end}
                  onChange={(value) => update({ ...prefs, quiet_hours_end: value })}
                  className="w-40"
                />
              </div>
            )}
          </div>

          <div className="flex flex-col gap-3 border-t border-separator-border pt-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-body-2-medium text-text-primary">Desktop notifications</p>
                <p className="text-caption-1-regular text-text-tertiary">
                  Show alerts on this computer while the app is open.
                </p>
              </div>
              <Switch
                size="sm"
                aria-label="Desktop notifications"
                isSelected={prefs.desktop_notifications}
                onChange={(value) => update({ ...prefs, desktop_notifications: value })}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-body-2-medium text-text-primary">Notification sound</p>
              <Select
                aria-label="Notification sound"
                selectedKey={prefs.notification_sound}
                onSelectionChange={(key) => update({ ...prefs, notification_sound: String(key ?? "chime") })}
                className="w-44"
              >
                <SelectItem id="chime">Chime</SelectItem>
                <SelectItem id="none">None</SelectItem>
              </Select>
            </div>
          </div>
        </div>
      </SectionCard>
    </div>
  );
}
