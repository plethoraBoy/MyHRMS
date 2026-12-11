"use client";

import { PageHeader } from "@workspace/ui/components/patterns/page-header";

import { ModulesSection } from "../sections/modules-section";

export function ModulesView() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Product modules"
        description="Global availability and per-tenant assignments for the seeded HR modules."
      />
      <ModulesSection />
    </div>
  );
}
