"use client";

import { useState } from "react";
import { RiAlertLine, RiCloseLine, RiMegaphoneLine } from "@/lib/icons";

import { useTenantAnnouncements } from "@workspace/api-client/hooks";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { cx } from "@workspace/ui/utils/cx";

import { useAuth } from "@/stores/auth-store";
import { isPlatformWorkspace } from "@/lib/navigation/items";
import { hasPermission, PERMISSIONS } from "@workspace/shared/permissions";

const DISMISSED_KEY = "announcement-dismissed";

function readDismissed(): string[] {
  try {
    const raw = window.localStorage.getItem(DISMISSED_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Currently active platform announcements for tenant workspaces. Dismissals
 * are per-browser (localStorage); failures render nothing rather than an
 * error banner over the workspace.
 */
export function AnnouncementBanner() {
  const user = useAuth((state) => state.user);
  // The endpoint requires employee.view; others would only get a 403.
  const canRead = hasPermission(user?.permissions ?? [], PERMISSIONS.employeeView);
  const announcements = useTenantAnnouncements(
    Boolean(user) && !isPlatformWorkspace(user?.tenantSlug) && canRead,
  );
  const [dismissed, setDismissed] = useState<string[]>(readDismissed);

  if (announcements.isError || !announcements.data) return null;
  const visible = announcements.data.data.filter((row) => !dismissed.includes(row.id));
  if (visible.length === 0) return null;

  const dismiss = (id: string) => {
    const next = [...dismissed, id];
    setDismissed(next);
    try {
      window.localStorage.setItem(DISMISSED_KEY, JSON.stringify(next));
    } catch {
      // Storage unavailable (private mode): dismissal lasts this session only.
    }
  };

  return (
    <div className="mb-4 flex flex-col gap-2" aria-label="Platform announcements">
      {visible.map((row) => {
        const maintenance = row.kind === "maintenance";
        return (
          <div
            key={row.id}
            className={cx(
              "flex items-start gap-3 rounded-3xl border border-border-button-default bg-background-secondary-default px-4 py-3",
            )}
          >
            {maintenance ? (
              <RiAlertLine aria-hidden className="mt-0.5 size-5 shrink-0 text-foreground-icon-secondary" />
            ) : (
              <RiMegaphoneLine aria-hidden className="mt-0.5 size-5 shrink-0 text-foreground-icon-secondary" />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-body-2-medium text-text-primary">{row.title}</p>
                <StatusBadge tone={maintenance ? "warning" : "info"}>{row.kind}</StatusBadge>
              </div>
              {row.body && <p className="text-body-2-regular text-text-secondary">{row.body}</p>}
            </div>
            <button
              type="button"
              aria-label={`Dismiss announcement: ${row.title}`}
              className="shrink-0 rounded-md p-1 text-text-secondary outline-none hover:bg-background-secondary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring"
              onClick={() => dismiss(row.id)}
            >
              <RiCloseLine aria-hidden className="size-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
