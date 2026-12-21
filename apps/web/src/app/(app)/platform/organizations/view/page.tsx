"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";

import { OrganizationDetailView } from "@/modules/platform/components/views/organization-detail-view";

function Content() {
  const id = useSearchParams().get("id");
  if (!id) {
    return <p className="text-body-2-regular text-text-secondary">This link is missing its organization id.</p>;
  }
  return <OrganizationDetailView id={id} />;
}

export default function Page() {
  return (
    <Suspense fallback={null}>
      <Content />
    </Suspense>
  );
}
