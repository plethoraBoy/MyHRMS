"use client";

import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";

import { AuditSection } from "../sections/audit-section";

export function SecurityView() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Security & compliance"
        description="Platform audit log with full search across recorded actions."
      />
      <AuditSection limit={100} />
      <SectionCard title="Sessions" description="Your own refresh-token sessions live under Settings.">
        <div className="p-5">
          <p className="text-body-2-regular text-text-secondary">
            Manage active sessions and revocations from Settings &gt; Sessions.
          </p>
        </div>
      </SectionCard>
    </div>
  );
}
