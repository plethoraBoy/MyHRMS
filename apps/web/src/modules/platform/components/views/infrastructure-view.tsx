"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiRefreshLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { api } from "@workspace/api-client/client";

import { toastApiError } from "../../lib/errors";
import { DatabaseServersSection } from "../sections/database-servers-section";
import { MigrationsSection } from "../sections/migrations-section";
import { ProvisioningJobsSection } from "../sections/provisioning-jobs-section";

export function InfrastructureView() {
  const queryClient = useQueryClient();
  const migrateAll = useMutation({
    mutationFn: () => api.migrateAllPlatformTenants(),
    onSuccess: (result) => {
      const migrated = result.data.migrated.length;
      const parts = [`Migrated ${migrated} ${migrated === 1 ? "tenant" : "tenants"}`];
      if (result.data.failed.length > 0) {
        parts.push(`${result.data.failed.length} failed`);
      }
      toast.success(parts.join(", "));
      queryClient.invalidateQueries({ queryKey: ["platform"] });
    },
    onError: (err) => toastApiError(err, "Migration failed"),
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Infrastructure"
        description="Tenant databases on the shared PostgreSQL server, and provisioning jobs."
        actions={
          <Button
            variant="secondary"
            size="small"
            leadingIcon={RiRefreshLine}
            disabled={migrateAll.isPending}
            onClick={() => migrateAll.mutate()}
          >
            Migrate all tenants
          </Button>
        }
      />
      <DatabaseServersSection />
    </div>
  );
}

export function ProvisioningJobsView() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Provisioning jobs" description="Every provisioning attempt with its real step and outcome." />
      <ProvisioningJobsSection />
    </div>
  );
}

export function MigrationsView() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Database migrations" description="Schema version per tenant migration run." />
      <MigrationsSection limit={50} />
    </div>
  );
}
