"use client";

import { useRouter } from "next/navigation";

import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";

import { CreateOrganizationForm } from "../sections/create-organization-form";
import { OrganizationsSection } from "../sections/organizations-section";

export function OrganizationsView() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Organizations"
        description="Every customer organization, its dedicated server and lifecycle status."
      />
      <OrganizationsSection showStats={false} />
    </div>
  );
}

export function OrganizationsNewView() {
  const router = useRouter();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Create organization"
        description="A dedicated PostgreSQL server and database are provisioned automatically."
      />
      <SectionCard title="Organization">
        <div className="p-5">
          <CreateOrganizationForm onCreated={() => router.replace("/platform/organizations")} />
        </div>
      </SectionCard>
    </div>
  );
}
