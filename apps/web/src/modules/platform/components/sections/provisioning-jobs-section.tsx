"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiDatabase2Line } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import type { ProvisioningJobRow } from "@workspace/shared/types";
import { api } from "@workspace/api-client/client";
import { usePlatformProvisioningJobs } from "@workspace/api-client/hooks";

import { toastApiError } from "../../lib/errors";

export function ProvisioningJobsSection() {
  const queryClient = useQueryClient();
  const jobs = usePlatformProvisioningJobs();
  const rows: ProvisioningJobRow[] = jobs.data?.data ?? [];
  const retry = useMutation({
    mutationFn: (id: string) => api.retryPlatformProvisioningJob(id),
    onSuccess: () => {
      toast.success("Provisioning retried successfully.");
      queryClient.invalidateQueries({ queryKey: ["platform"] });
    },
    onError: (err) => toastApiError(err, "Retry failed"),
  });

  const columns: DataTableColumn<ProvisioningJobRow>[] = [
    { id: "organisation", header: "Organization", isRowHeader: true, cell: (row) => row.organisation },
    {
      id: "status",
      header: "Status",
      cell: (row) => (
        <StatusBadge tone={row.status === "succeeded" ? "success" : row.status === "failed" ? "danger" : "warning"}>
          {row.status}
        </StatusBadge>
      ),
    },
    { id: "step", header: "Step", cell: (row) => row.step },
    { id: "attempts", header: "Attempt", cell: (row) => row.attempts },
    {
      id: "error",
      header: "Error",
      cell: (row) => (
        <span className="block max-w-64 truncate text-caption-1-regular text-text-error-primary">{row.error ?? "-"}</span>
      ),
    },
    {
      id: "actions",
      header: "",
      cell: (row) =>
        row.status === "failed" ? (
          <Button variant="ghost" size="xs" disabled={retry.isPending} onClick={() => retry.mutate(row.id)}>
            Retry
          </Button>
        ) : null,
    },
  ];

  return (
    <SectionCard title="Provisioning history" description="Every provisioning attempt with its real step and outcome.">
      {jobs.isLoading ? (
        <div className="flex flex-col gap-3 p-5">
          <Skeleton shape="text" className="h-10 w-full" />
        </div>
      ) : (
        <DataTable<ProvisioningJobRow>
          aria-label="Provisioning jobs"
          columns={columns}
          rows={rows}
          rowId={(row) => row.id}
          empty={<EmptyState icon={RiDatabase2Line} title="No provisioning runs yet" />}
        />
      )}
    </SectionCard>
  );
}
