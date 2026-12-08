"use client";

import { ThemeToggle } from "@workspace/ui/components/application/theme/theme-toggle";
import { AgentThinking } from "@workspace/ui/components/application/agent-thinking/agent-thinking";
import { ComposerLoader } from "@workspace/ui/components/application/composer-loader/composer-loader";
import { AuthCard } from "@workspace/ui/components/application/auth/auth-card";
import { NotificationCenter } from "@workspace/ui/components/application/notification-center/notification-center";
import { RevenueChartCard } from "@workspace/ui/components/application/dashboard/revenue-chart-card";
import { OrdersChartCard } from "@workspace/ui/components/application/dashboard/orders-chart-card";
import { ImportantAlertsCard } from "@workspace/ui/components/application/medical/important-alerts-card";
import { PatientInfoCard } from "@workspace/ui/components/application/medical/patient-info-card";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";

/**
 * Application-level BoardUI blocks that are self-contained enough to preview.
 * Full-page blocks (agent chat, app shell, sidebar, settings modal, data grid)
 * are installed but not embedded in the studio.
 */
export function BlocksGallery() {
  return (
    <>
      <SectionCard title="Blocks · assistant" description="Thinking, composer loader and theme toggle.">
        <div className="flex flex-col gap-5 p-5">
          <div className="flex flex-wrap items-center gap-6">
            <AgentThinking variant="wave" label="Thinking" />
            <AgentThinking variant="stars" label="Searching documents" />
            <AgentThinking variant="infinity" label="Streaming" />
            <AgentThinking variant="spin" label="Working" />
            <ThemeToggle />
          </div>
          <ComposerLoader active>
            <div className="rounded-full border border-border-button-default bg-background-primary-default px-4 py-2 text-body-2-regular text-text-secondary">
              Ask anything…
            </div>
          </ComposerLoader>
        </div>
      </SectionCard>

      <SectionCard title="Blocks · charts" description="BoardUI chart cards with theme-aware tokens.">
        <div className="grid grid-cols-1 gap-4 p-5 lg:grid-cols-2">
          <RevenueChartCard />
          <OrdersChartCard />
        </div>
      </SectionCard>

      <SectionCard title="Blocks · workspace" description="Notification center and sign-in card.">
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

      <SectionCard title="Blocks · info cards" description="Alert feed and profile card.">
        <div className="grid grid-cols-1 items-start gap-5 p-5 lg:grid-cols-2">
          <ImportantAlertsCard />
          <PatientInfoCard />
        </div>
      </SectionCard>
    </>
  );
}
