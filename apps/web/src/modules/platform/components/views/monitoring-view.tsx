"use client";

import { PageHeader } from "@workspace/ui/components/patterns/page-header";

import { ServiceHealthSection } from "../sections/service-health-section";

export function MonitoringView() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Monitoring" description="Live probe of every platform service (GET /health/live)." />
      <ServiceHealthSection />
    </div>
  );
}
