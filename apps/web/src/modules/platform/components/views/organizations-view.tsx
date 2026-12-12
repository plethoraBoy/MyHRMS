import { PageHeader } from "@workspace/ui/components/patterns/page-header";

import { OrganizationsSection } from "../sections/organizations-section";

export function OrganizationsView() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Organizations"
        description="Manage customer tenants, their dedicated databases, subscriptions and lifecycle."
      />
      <OrganizationsSection showStats={false} />
    </div>
  );
}
