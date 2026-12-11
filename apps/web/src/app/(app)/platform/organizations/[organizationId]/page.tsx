import { OrganizationDetailView } from "@/modules/platform/components/views/organization-detail-view";

export default async function Page({ params }: { params: Promise<{ organizationId: string }> }) {
  const { organizationId } = await params;
  return <OrganizationDetailView id={organizationId} />;
}
