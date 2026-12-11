"use client";

import { PageHeader } from "@workspace/ui/components/patterns/page-header";

import { AnnouncementsSection } from "./sections/announcements-section";
import { AuditSection } from "./sections/audit-section";
import { DatabaseServersSection } from "./sections/database-servers-section";
import { InvoicesSection } from "./sections/invoices-section";
import { MigrationsSection } from "./sections/migrations-section";
import { ModulesSection } from "./sections/modules-section";
import { OrganizationsSection } from "./sections/organizations-section";
import { ProvisioningJobsSection } from "./sections/provisioning-jobs-section";
import { ServiceHealthSection } from "./sections/service-health-section";
import { SubscriptionsSection } from "./sections/subscriptions-section";
import { SupportTicketsSection } from "./sections/support-tickets-section";

/** Platform overview: every control-plane surface composed from its section. */
export function PlatformView() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Platform"
        description="Manage customer organizations, their independent databases and lifecycles."
      />
      <OrganizationsSection />
      <ProvisioningJobsSection />
      <SubscriptionsSection />
      <ServiceHealthSection />
      <DatabaseServersSection />
      <MigrationsSection limit={10} />
      <AuditSection limit={10} />
      <InvoicesSection />
      <ModulesSection />
      <SupportTicketsSection />
      <AnnouncementsSection />
    </div>
  );
}
