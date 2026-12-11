"use client";

import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import type { ServiceHealthRow } from "@workspace/shared/types";
import { usePlatformServiceHealth } from "@workspace/api-client/hooks";

export function ServiceHealthSection() {
  const serviceHealth = usePlatformServiceHealth();
  const serviceRows: ServiceHealthRow[] = serviceHealth.data?.data ?? [];
  const healthyCount = serviceRows.filter((service) => service.status === "healthy").length;

  return (
    <SectionCard
      title="Microservices"
      description={`${healthyCount} of ${serviceRows.length} healthy at last probe.`}
    >
      {serviceHealth.isLoading ? (
        <div className="p-5">
          <Skeleton shape="text" className="h-10 w-full" />
        </div>
      ) : serviceHealth.isError ? (
        <ErrorState message="Service registry is unavailable." />
      ) : (
        <ul className="divide-y divide-separator-border">
          {serviceRows.map((service) => (
            <li key={service.service} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
              <StatusBadge tone={service.status === "healthy" ? "success" : "danger"}>{service.status}</StatusBadge>
              <span className="text-body-2-medium text-text-primary">{service.service}</span>
              <p className="text-caption-1-regular text-text-tertiary">
                port {service.port} - {service.url}
              </p>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
