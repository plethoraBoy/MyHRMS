"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { api } from "@workspace/api-client/client";

import { AuditSection } from "../sections/audit-section";

function SecretsStatusSection() {
  const secrets = useQuery({
    queryKey: ["platform", "secrets-status"],
    queryFn: () => api.platformSecretsStatus(),
  });
  const rows = secrets.data?.data ?? [];
  return (
    <SectionCard title="Secrets and certificates" description="Configuration presence by name only. Values are never exposed; rotate by updating the deployment environment and restarting.">
      <div className="p-5">
        {secrets.isLoading ? (
          <Skeleton className="h-24 rounded-xl" />
        ) : secrets.isError ? (
          <ErrorState message="Secret status could not be loaded." retry={<Button variant="secondary" size="small" onClick={() => secrets.refetch()}>Try again</Button>} />
        ) : (
          <ul className="flex flex-col gap-2">
            {rows.map((row) => (
              <li key={row.name} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-separator-border px-3 py-2">
                <span className="min-w-0">
                  <span className="block truncate text-body-2-medium text-text-primary" dir="ltr">{row.name}</span>
                  <span className="block text-caption-1-regular text-text-tertiary">{row.purpose}</span>
                </span>
                <StatusBadge tone={row.configured ? "success" : "warning"}>{row.configured ? "Configured" : "Missing"}</StatusBadge>
              </li>
            ))}
          </ul>
        )}
      </div>
    </SectionCard>
  );
}

export function SecurityView() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Security and compliance"
        description="Platform audit history with server-side search, filters and CSV export."
      />
      <AuditSection />
      <SecretsStatusSection />
      <SectionCard title="Sessions" description="Your own refresh-token sessions.">
        <div className="flex flex-col gap-3 p-5">
          <p className="text-body-2-regular text-text-secondary">
            Review and revoke your active sessions from your account settings, or manage other administrators from
            Platform Administration.
          </p>
          <span className="flex flex-wrap gap-4">
            <Link href="/settings" className="text-body-2-medium rounded-sm text-text-accent outline-none hover:underline focus-visible:ring-2 focus-visible:ring-border-focus-ring">
              My sessions
            </Link>
            <Link href="/platform/admin" className="text-body-2-medium rounded-sm text-text-accent outline-none hover:underline focus-visible:ring-2 focus-visible:ring-border-focus-ring">
              Administrators and sessions
            </Link>
          </span>
        </div>
      </SectionCard>
    </div>
  );
}
