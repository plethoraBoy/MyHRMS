"use client";

import { PageHeader } from "@workspace/ui/components/patterns/page-header";

import { InvoicesSection } from "../sections/invoices-section";
import { PlansSection } from "../sections/plans-section";
import { SubscriptionsSection } from "../sections/subscriptions-section";

export function BillingView() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Billing"
        description="Subscription plans, organization subscriptions and the manual invoice ledger."
      />
      <PlansSection />
      <SubscriptionsSection />
      <InvoicesSection />
    </div>
  );
}
