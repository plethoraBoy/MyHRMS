"use client";

import { PageHeader } from "@workspace/ui/components/patterns/page-header";

import { PlansSection } from "@/modules/platform/components/sections/plans-section";

export default function Page() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Pricing & add-ons" description="Subscription plans, pricing and entitlements." />
      <PlansSection />
    </div>
  );
}
