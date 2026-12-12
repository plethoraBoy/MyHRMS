"use client";

import { PageHeader } from "@workspace/ui/components/patterns/page-header";

import { InvoicesSection } from "@/modules/platform/components/sections/invoices-section";

export default function Page() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Invoices & payments" description="Manual billing ledger — record payments against invoices to mark them paid." />
      <InvoicesSection />
    </div>
  );
}
