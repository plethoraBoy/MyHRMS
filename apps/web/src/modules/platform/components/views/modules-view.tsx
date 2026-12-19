"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";

import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";

import { PlatformControlCenter, type StudioTab } from "../platform-control-center";
import { ModulesSection } from "../sections/modules-section";

const STUDIO_TABS: StudioTab[] = ["overview", "modules", "apis", "services", "features", "schema", "billing", "integrations", "releases"];

function ModulesTabs() {
  const params = useSearchParams();
  const tab = params.get("tab");
  const studioTab = STUDIO_TABS.includes(tab as StudioTab) ? (tab as StudioTab) : null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Product and modules"
        description="Module catalogue, tenant assignments, Studio tooling and releases in one place."
      />
      <ModulesSection />
      <PlatformControlCenter initialTab={studioTab ?? "modules"} />
    </div>
  );
}

export function ModulesView() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-col gap-4">
          <Skeleton className="h-24 rounded-3xl" />
          <Skeleton className="h-64 rounded-3xl" />
        </div>
      }
    >
      <ModulesTabs />
    </Suspense>
  );
}
