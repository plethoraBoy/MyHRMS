"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiDatabase2Line } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@workspace/ui/components/base/modal/modal";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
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
  const [selected, setSelected] = useState<ProvisioningJobRow | null>(null);
  const retry = useMutation({
    mutationFn: (id: string) => api.retryPlatformProvisioningJob(id),
    onSuccess: () => {
      toast.success("Provisioning retried.");
      setSelected(null);
      queryClient.invalidateQueries({ queryKey: ["platform"] });
    },
    onError: (err) => toastApiError(err, "Retry failed"),
  });
  const cancel = useMutation({
    mutationFn: (id: string) => api.cancelProvisioningJob(id),
    onSuccess: () => {
      toast.success("Job cancelled.");
      setSelected(null);
      queryClient.invalidateQueries({ queryKey: ["platform"] });
    },
    onError: (err) => toastApiError(err, "Cancel failed"),
  });

  const columns: DataTableColumn<ProvisioningJobRow>[] = [
    { id: "organisation", header: "Organization", isRowHeader: true, cell: (row) => row.organisation },
    {
      id: "status",
      header: "Status",
      cell: (row) => (
        <StatusBadge tone={row.status === "succeeded" ? "success" : row.status === "failed" ? "danger" : "warning"}>
          <span className="capitalize">{row.status}</span>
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
      cell: (row) => (
        <span className="flex gap-1">
          <Button variant="ghost" size="xs" onClick={() => setSelected(row)}>
            Details
          </Button>
          {row.status === "failed" && (
            <Button variant="secondary" size="xs" disabled={retry.isPending} onClick={() => retry.mutate(row.id)}>
              Retry
            </Button>
          )}
        </span>
      ),
    },
  ];

  return (
    <SectionCard title="Provisioning history" description="Every provisioning attempt with its real step and outcome.">
      {jobs.isLoading ? (
        <div className="flex flex-col gap-3 p-5">
          <Skeleton shape="text" className="h-10 w-full" />
        </div>
      ) : jobs.isError ? (
        <ErrorState
          message="Provisioning history could not be loaded."
          retry={
            <Button variant="secondary" size="small" onClick={() => jobs.refetch()}>
              Try again
            </Button>
          }
        />
      ) : (
        <DataTable<ProvisioningJobRow>
          flush
          aria-label="Provisioning jobs"
          columns={columns}
          rows={rows}
          rowId={(row) => row.id}
          empty={<EmptyState icon={RiDatabase2Line} title="No provisioning runs yet" />}
        />
      )}

      <Modal size="md" isOpen={selected !== null} onOpenChange={(open) => !open && setSelected(null)}>
        <ModalHeader
          title={selected ? `Job · ${selected.organisation}` : "Job"}
          description={selected ? `Status ${selected.status} · step ${selected.step} · attempt ${selected.attempts}` : ""}
        />
        <ModalBody className="flex flex-col gap-3 py-2">
          {selected?.error ? (
            <p className="rounded-xl border border-separator-border bg-background-secondary-default p-3 text-body-2-regular text-text-error-primary">
              {selected.error}
            </p>
          ) : (
            <p className="text-body-2-regular text-text-secondary">No error recorded for this attempt.</p>
          )}
          <p className="text-caption-1-regular text-text-tertiary">
            Created {selected ? new Date(selected.created_at).toLocaleString() : ""}
            {selected?.finished_at ? ` · Finished ${new Date(selected.finished_at).toLocaleString()}` : ""}
          </p>
        </ModalBody>
        <ModalFooter>
          {selected && ["pending", "queued", "created"].includes(selected.status) && (
            <Button
              variant="danger"
              size="small"
              disabled={cancel.isPending}
              onClick={() => {
                if (window.confirm("Cancel this provisioning job?")) cancel.mutate(selected.id);
              }}
            >
              Cancel job
            </Button>
          )}
          {selected?.status === "failed" && (
            <Button variant="primary" size="small" disabled={retry.isPending} onClick={() => retry.mutate(selected.id)}>
              Retry provisioning
            </Button>
          )}
        </ModalFooter>
      </Modal>
    </SectionCard>
  );
}
