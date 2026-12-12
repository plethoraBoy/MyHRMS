"use client";

import { useQuery } from "@tanstack/react-query";
import { RiDatabase2Line } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { api } from "@workspace/api-client/client";
import { usePlatformAuditLogs } from "@workspace/api-client/hooks";

import { AnnouncementsSection } from "../sections/announcements-section";
import { MigrationsSection } from "../sections/migrations-section";
import { ProvisioningJobsSection } from "../sections/provisioning-jobs-section";
import { ServiceHealthSection } from "../sections/service-health-section";

/** G — only metrics the platform actually collects; the rest stays unavailable. */
function SystemMetricsSection() {
  const usage = useQuery({ queryKey: ["platform", "usage-all"], queryFn: () => api.platformUsage() });
  const rows = usage.data?.data ?? [];
  const totalBytes = rows.reduce((sum, r) => sum + (r.database_size_bytes ?? 0), 0);
  const totalConns = rows.reduce((sum, r) => sum + (r.connections ?? 0), 0);
  const reachable = rows.filter((r) => r.reachable).length;

  return (
    <SectionCard title="System metrics" description="Database storage and connections across tenant databases. CPU/memory are not exposed by this infrastructure and are shown as unavailable.">
      <div className="p-5 pt-4">
        {usage.isLoading ? (
          <Skeleton className="h-20 rounded-xl" />
        ) : usage.isError ? (
          <ErrorState message="System metrics could not be loaded." retry={<Button variant="secondary" size="small" onClick={() => usage.refetch()}>Try again</Button>} />
        ) : (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              { label: "Tenant databases reachable", value: `${reachable} / ${rows.length}` },
              { label: "Total database storage", value: `${(totalBytes / 1024 / 1024).toFixed(1)} MB` },
              { label: "Live connections", value: String(totalConns) },
              { label: "CPU / memory", value: "unavailable" },
            ].map((stat) => (
              <div key={stat.label} className="rounded-2xl border border-separator-border bg-background-secondary-default p-4">
                <p className="truncate text-caption-1-semibold text-text-tertiary">{stat.label}</p>
                <p className="mt-1 text-title-2-semibold text-text-primary">{stat.value}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </SectionCard>
  );
}

/** Recent failed operations from the platform audit trail (real records only). */
function RecentFailuresSection() {
  const failures = usePlatformAuditLogs({ action: "failed", per_page: 10 });
  const rows = failures.data?.data ?? [];
  return (
    <SectionCard title="Recent failures" description="Failed provisioning, login and operational events from the audit trail.">
      <div className="p-5 pt-4">
        {failures.isLoading ? (
          <Skeleton className="h-20 rounded-xl" />
        ) : failures.isError ? (
          <ErrorState message="Recent failures could not be loaded." retry={<Button variant="secondary" size="small" onClick={() => failures.refetch()}>Try again</Button>} />
        ) : rows.length === 0 ? (
          <EmptyState icon={RiDatabase2Line} title="No recent failures" body="Failed operations recorded in the audit trail appear here." />
        ) : (
          <ul className="flex flex-col gap-2">
            {rows.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-separator-border px-3 py-2">
                <span className="text-body-2-medium text-text-primary">{row.action}</span>
                <span className="text-caption-1-regular text-text-tertiary">
                  {row.target_type} {row.target_id ?? ""} · {new Date(row.created_at).toLocaleString()}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </SectionCard>
  );
}

export function MonitoringView() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Monitoring & operations"
        description="Live service probes, provisioning and migration health, and platform announcements."
      />
      <ServiceHealthSection />
      <SystemMetricsSection />
      <RecentFailuresSection />
      <ProvisioningJobsSection />
      <MigrationsSection limit={10} />
      <AnnouncementsSection />
    </div>
  );
}
