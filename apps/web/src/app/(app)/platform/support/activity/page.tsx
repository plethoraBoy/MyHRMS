"use client";

import { PageHeader } from "@workspace/ui/components/patterns/page-header";

import { AuditSection } from "@/modules/platform/components/sections/audit-section";

export default function Page() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Support activity" description="Audited support and access-grant operations across tenants." />
      <AuditSection presetAction="support" />
    </div>
  );
}
