"use client";

import { AuthCard } from "@workspace/ui/components/application/auth/auth-card";
import { NotificationCenter } from "@workspace/ui/components/application/notification-center/notification-center";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";

/**
 * Application-level BoardUI blocks that are self-contained enough to preview.
 * Full-page blocks (app shell, sidebar, settings modal, data grid) are installed
 * but not embedded in the studio.
 */
export function BlocksGallery() {
  return (
    <SectionCard title="App blocks" description="Notification center and sign-in card.">
      <div className="grid grid-cols-1 items-start gap-5 p-5 lg:grid-cols-2">
        <NotificationCenter
          notifications={[
            {
              id: "n1",
              category: "activity",
              group: "Today",
              title: "Leave approved",
              description: "Your annual leave request was approved.",
              timestamp: "2m",
              unread: true,
              status: "success",
            },
            {
              id: "n2",
              category: "system",
              group: "Yesterday",
              title: "Attendance policy updated",
              description: "The grace period is now 10 minutes.",
              timestamp: "1d",
              status: "information",
            },
          ]}
        />
        <AuthCard />
      </div>
    </SectionCard>
  );
}
