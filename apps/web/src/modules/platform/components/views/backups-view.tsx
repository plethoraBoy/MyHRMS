"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RiDatabase2Line } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { api, ApiError } from "@workspace/api-client/client";

import { toastApiError } from "../../lib/errors";
import { ConfirmDialog } from "@/components/confirm-dialog";

/** C — backup inventory across all tenants; restore stays per-tenant with confirmation. */
export function BackupsView() {
  const queryClient = useQueryClient();
  const backups = useQuery({
    queryKey: ["platform", "backups-all"],
    queryFn: () => api.platformBackups(),
  });
  const [confirmRestore, setConfirmRestore] = useState<{ tenantId: string; file: string; tenantName: string } | null>(null);

  const restore = useMutation({
    mutationFn: (vars: { tenantId: string; file: string }) => api.restorePlatformTenant(vars.tenantId, vars.file),
    onSuccess: () => {
      toast.success("Backup restored.");
      void queryClient.invalidateQueries({ queryKey: ["platform"] });
    },
    onError: (err) => toastApiError(err, "Restore failed"),
  });

  const rows = backups.data?.data ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Backup & recovery"
        description="Every tenant backup archive. Restoring replaces the tenant's current data — confirmation required."
      />
      <SectionCard title="Backups" description="Newest first. Retention keeps the newest backups per tenant (TENANT_DB_BACKUP_RETENTION).">
        <div className="p-5 pt-4">
          {backups.isLoading ? (
            <Skeleton className="h-32 rounded-2xl" />
          ) : backups.isError ? (
            <ErrorState
              message={backups.error instanceof ApiError ? backups.error.message : "Backups could not be loaded."}
              retry={
                <Button variant="secondary" size="small" onClick={() => backups.refetch()}>
                  Try again
                </Button>
              }
            />
          ) : rows.length === 0 ? (
            <EmptyState icon={RiDatabase2Line} title="No backups yet" body="Use Backup now on a tenant's Backup & server tab." />
          ) : (
            <ul className="flex flex-col gap-2">
              {rows.map((row) => (
                <li key={row.file} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-separator-border px-3 py-2">
                  <span className="min-w-0">
                    <span className="block truncate text-body-2-medium text-text-primary">{row.file}</span>
                    <span className="block text-caption-1-regular text-text-tertiary">
                      {row.tenant_name || row.tenant_slug || "unknown tenant"} · {Math.round(row.size / 1024)} KB
                      {row.created_at ? ` · ${new Date(row.created_at).toLocaleString()}` : ""}
                    </span>
                  </span>
                  {row.tenant_id && row.tenant_id !== "00000000-0000-0000-0000-000000000000" && (
                    <Button
                      variant="secondary"
                      size="xs"
                      disabled={restore.isPending}
                      onClick={() => setConfirmRestore({ tenantId: row.tenant_id, file: row.file, tenantName: row.tenant_name })}
                    >
                      Restore
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </SectionCard>

      <ConfirmDialog
        open={confirmRestore !== null}
        title="Restore backup?"
        description={`This replaces all current data in ${confirmRestore?.tenantName ?? "the tenant"} with "${confirmRestore?.file ?? ""}".`}
        confirmLabel="Restore backup"
        onCancel={() => setConfirmRestore(null)}
        onConfirm={() => {
          if (confirmRestore) restore.mutate({ tenantId: confirmRestore.tenantId, file: confirmRestore.file });
          setConfirmRestore(null);
        }}
      />
    </div>
  );
}
