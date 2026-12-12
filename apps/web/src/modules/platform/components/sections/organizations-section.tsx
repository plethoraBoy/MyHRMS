"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiBuilding2Line, RiRefreshLine } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@workspace/ui/components/base/modal/modal";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import type { PlatformOrganization } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { usePlatformOrganizations } from "@workspace/api-client/hooks";

import { toastApiError } from "../../lib/errors";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DB_TONE } from "../../lib/tones";
import { CreateOrganizationForm } from "./create-organization-form";

export function OrganizationsSection({ showStats = true }: { showStats?: boolean }) {
  const queryClient = useQueryClient();
  const organizations = usePlatformOrganizations();
  const rows = organizations.data?.data ?? [];

  const [createOpen, setCreateOpen] = useState(false);
  const [retryOrganization, setRetryOrganization] = useState<PlatformOrganization | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [detailsName, setDetailsName] = useState("");
  const [usage, setUsage] = useState<Record<string, unknown> | null>(null);
  const [events, setEvents] = useState<Array<{ id: number; event: string; created_at: string }>>([]);
  const [backups, setBackups] = useState<Array<{ file: string; size: number }>>([]);
  const [detailsBusy, setDetailsBusy] = useState(false);
  const [confirmRestore, setConfirmRestore] = useState<{ id: string; file: string } | null>(null);
  const [confirmSuspend, setConfirmSuspend] = useState<{ id: string; purge: boolean } | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["platform"] });
  const fail = (err: unknown) => toastApiError(err, "Platform request failed");

  const loadDetails = async (id: string) => {
    setDetailsBusy(true);
    try {
      const [u, e, b] = await Promise.all([
        api.platformOrganizationUsage(id),
        api.platformOrganizationEvents(id),
        api.listPlatformTenantBackups(id),
      ]);
      setUsage(u.data);
      setEvents(e.data);
      setBackups(b.data);
    } catch (err) {
      fail(err);
    } finally {
      setDetailsBusy(false);
    }
  };

  const openDetails = (row: PlatformOrganization) => {
    setDetailsId(row.id);
    setDetailsName(row.name);
    setUsage(null);
    setEvents([]);
    setBackups([]);
    void loadDetails(row.id);
  };

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: "active" | "suspended" }) =>
      api.setPlatformOrganizationStatus(id, status),
    onSuccess: (_data, vars) => {
      toast.success(vars.status === "suspended" ? "Organization suspended successfully." : "Organization activated successfully.");
      refresh();
    },
    onError: fail,
  });

   const migrateMutation = useMutation({
    mutationFn: (id: string) => api.migratePlatformTenant(id),
    onSuccess: (result) => {
      toast.success(`Schema at version ${result.data.schema_version} applied.`);
      refresh();
    },
    onError: fail,
  });

  const migrateAllMutation = useMutation({
    mutationFn: () => api.migrateAllPlatformTenants(),
    onSuccess: (result) => {
      const parts = [`Migrated ${result.data.migrated.length} tenant(s)`];
      if (result.data.failed.length > 0) {
        parts.push(`${result.data.failed.length} failed`);
      }
      toast.success(`${parts.join(", ")}.`);
      refresh();
    },
    onError: fail,
  });

  const backupMutation = useMutation({
    mutationFn: (id: string) => api.backupPlatformTenant(id),
    onSuccess: () => {
      toast.success("Backup created successfully.");
      if (detailsId) void loadDetails(detailsId);
    },
    onError: fail,
  });

  const restoreMutation = useMutation({
    mutationFn: ({ id, file }: { id: string; file: string }) => api.restorePlatformTenant(id, file),
    onSuccess: () => toast.success("Backup restored successfully."),
    onError: fail,
  });

  const decommissionMutation = useMutation({
    mutationFn: ({ id, purge }: { id: string; purge: boolean }) =>
      api.decommissionPlatformOrganization(id, purge),
    onSuccess: () => {
      toast.success("Organization suspended successfully.");
      setDetailsId(null);
      refresh();
    },
    onError: fail,
  });

  const active = rows.filter((row) => row.status === "active").length;
  const suspended = rows.filter((row) => row.status === "suspended").length;
  const pending = rows.filter((row) => row.db_status === "provisioning" || row.db_status === "pending").length;
  const failed = rows.filter((row) => row.db_status === "failed").length;

  const checkHealth = async (id: string) => {
    try {
      const result = await api.platformOrganizationHealth(id);
      if (result.data.healthy) {
        toast.success(`${result.data.database} is healthy.`);
      } else {
        toast.error(`${result.data.database} is unreachable.`);
      }
    } catch (err) {
      fail(err);
    }
  };

  const columns: DataTableColumn<PlatformOrganization>[] = [
    {
      id: "name",
      header: "Organization",
      isRowHeader: true,
      cell: (row) => (
        <div className="flex flex-col">
          <span className="text-body-2-medium text-text-primary">{row.name}</span>
          <span className="text-caption-1-regular text-text-tertiary">{row.slug}</span>
        </div>
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: (row) => <StatusBadge tone={row.status === "active" ? "success" : "danger"}>{row.status}</StatusBadge>,
    },
    {
      id: "database",
      header: "Database",
      cell: (row) => (
        <div className="flex flex-col">
          <span className="text-body-2-regular text-text-primary">{row.db_name ?? "not provisioned"}</span>
          {row.last_error && (
            <span className="max-w-64 truncate text-caption-1-regular text-text-error-primary">
              {row.last_error}
            </span>
          )}
        </div>
      ),
    },
    {
      id: "db_status",
      header: "DB status",
      cell: (row) =>
        row.db_status ? (
          <StatusBadge tone={DB_TONE[row.db_status] ?? "neutral"}>{row.db_status}</StatusBadge>
        ) : (
          <span className="text-text-tertiary">-</span>
        ),
    },
    {
      id: "server",
      header: "Dedicated server",
      cell: (row) => (
        <div className="flex flex-col">
          <span className="text-body-2-regular text-text-primary">
            {row.server_host ? `${row.server_host}:${row.server_port}` : "not provisioned"}
          </span>
          <span className="text-caption-1-regular text-text-tertiary">
            {row.server_provider ?? "-"}
            {row.server_status ? ` · ${row.server_status}` : ""}
          </span>
        </div>
      ),
    },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <div className="flex flex-wrap items-center justify-end gap-1">
          <Link
            href={`/platform/organizations/${row.id}`}
            className="rounded-lg px-2 py-1 text-body-2-medium text-text-secondary underline-offset-2 outline-none hover:text-text-primary hover:underline focus-visible:ring-2 focus-visible:ring-border-focus-ring"
          >
            Open
          </Link>
          <Button variant="ghost" size="xs" onClick={() => openDetails(row)}>
            Details
          </Button>
          {row.db_status === "failed" || row.db_status === null ? (
            <Button
              variant="ghost"
              size="xs"
              leadingIcon={RiRefreshLine}
              onClick={() => setRetryOrganization(row)}
            >
              Provision
            </Button>
          ) : (
            <>
              <Button variant="ghost" size="xs" onClick={() => checkHealth(row.id)}>
                Health
              </Button>
              <Button
                variant="ghost"
                size="xs"
                disabled={migrateMutation.isPending}
                onClick={() => migrateMutation.mutate(row.id)}
              >
                Migrate
              </Button>
            </>
          )}
          {row.slug !== "platform" && row.slug !== "default" ? (
            <Button
              variant="ghost"
              size="xs"
              disabled={statusMutation.isPending}
              onClick={() =>
                statusMutation.mutate({
                  id: row.id,
                  status: row.status === "active" ? "suspended" : "active",
                })
              }
            >
              {row.status === "active" ? "Suspend" : "Activate"}
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <>
      {showStats && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            { label: "Organizations", value: rows.length },
            { label: "Active", value: active },
            { label: "Suspended", value: suspended },
            { label: "Provisioning / failed", value: `${pending} / ${failed}` },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-2xl border border-border-button-default bg-background-primary-default p-4 shadow-card"
            >
              <p className="text-caption-1-regular text-text-tertiary">{stat.label}</p>
              <p className="text-title-2-semibold text-text-primary">{stat.value}</p>
            </div>
          ))}
        </div>
      )}

      <SectionCard
        title="Organizations"
        description="Each organization runs on its own PostgreSQL server and database."
        action={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="xs"
              leadingIcon={RiRefreshLine}
              disabled={migrateAllMutation.isPending}
              onClick={() => migrateAllMutation.mutate()}
            >
              Migrate all
            </Button>
            <Button variant="primary" size="xs" leadingIcon={RiAddLine} onClick={() => setCreateOpen(true)}>
              Create organization
            </Button>
          </div>
        }
      >
        {organizations.isLoading ? (
          <div className="flex flex-col gap-3 p-5">
            <Skeleton shape="text" className="h-10 w-full" />
            <Skeleton shape="text" className="h-10 w-full" />
          </div>
        ) : organizations.isError ? (
          <ErrorState message="Platform administration requires the super admin role." />
        ) : (
          <DataTable<PlatformOrganization>
            aria-label="Organizations"
            columns={columns}
            rows={rows}
            rowId={(row) => row.id}
            empty={
              <EmptyState
                icon={RiBuilding2Line}
                title="No organizations yet"
                body="Create one to provision its database automatically."
              />
            }
          />
        )}
      </SectionCard>

      <Modal size="md" isOpen={createOpen} onOpenChange={setCreateOpen}>
        <ModalHeader
          title="Create organization"
          description="A dedicated PostgreSQL server and database are provisioned automatically for this organization."
        />
        <ModalBody className="py-2">
          <CreateOrganizationForm onCreated={() => setCreateOpen(false)} onCancel={() => setCreateOpen(false)} />
        </ModalBody>
      </Modal>

      <Modal size="md" isOpen={retryOrganization !== null} onOpenChange={(open) => !open && setRetryOrganization(null)}>
        <ModalHeader
          title={`Recover ${retryOrganization?.name ?? "organization"} provisioning`}
          description="Retry the tenant database setup and ensure its first tenant administrator exists. Existing administrator accounts are preserved."
        />
        <ModalBody className="py-2">
          {retryOrganization && (
            <CreateOrganizationForm
              organizationId={retryOrganization.id}
              onCreated={() => {
                setRetryOrganization(null);
                refresh();
              }}
              onCancel={() => setRetryOrganization(null)}
            />
          )}
        </ModalBody>
      </Modal>

      <Modal size="lg" isOpen={detailsId !== null} onOpenChange={(open) => !open && setDetailsId(null)}>
        <ModalHeader
          title={`${detailsName} server`}
          description="Dedicated PostgreSQL server: usage, events and lifecycle."
        />
        <ModalBody className="flex flex-col gap-4 py-2">
          {detailsBusy && <p className="text-body-2-regular text-text-tertiary">Loading server details...</p>}
          {usage && (
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
              {[
                ["Provider", String(usage.provider ?? "-")],
                ["Port", String(usage.port ?? "-")],
                ["Server status", String(usage.server_status ?? "-")],
                ["Healthy", usage.healthy === true ? "Yes" : "No"],
                [
                  "Database size",
                  usage.database_size_bytes !== undefined
                    ? `${Math.round(Number(usage.database_size_bytes) / 1048576)} MB`
                    : "-",
                ],
                [
                  "Connections",
                  usage.connections !== undefined
                    ? `${String(usage.connections)} / ${String(usage.max_connections)}`
                    : "-",
                ],
                ["Schema version", usage.schema_version !== undefined ? String(usage.schema_version) : "-"],
                ["Database", String(usage.database ?? "-")],
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg border border-separator-border p-2">
                  <p className="text-caption-1-regular text-text-tertiary">{label}</p>
                  <p className="truncate text-body-2-regular text-text-primary">{value}</p>
                </div>
              ))}
            </div>
          )}

          <div>
            <p className="mb-1 text-caption-1-regular text-text-tertiary">Infrastructure events</p>
            {events.length === 0 ? (
              <p className="text-body-2-regular text-text-tertiary">No events recorded.</p>
            ) : (
              <ul className="flex max-h-32 flex-col gap-1 overflow-auto">
                {events.map((event) => (
                  <li key={event.id} className="flex justify-between gap-2 text-body-2-regular">
                    <span className="text-text-primary">{event.event}</span>
                    <span className="text-text-tertiary">{new Date(event.created_at).toLocaleString()}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <p className="text-caption-1-regular text-text-tertiary">Backups</p>
              <Button
                variant="ghost"
                size="xs"
                leadingIcon={RiRefreshLine}
                disabled={backupMutation.isPending || !detailsId}
                onClick={() => detailsId && backupMutation.mutate(detailsId)}
              >
                Backup now
              </Button>
            </div>
            {backups.length === 0 ? (
              <p className="text-body-2-regular text-text-tertiary">No backups yet.</p>
            ) : (
              <ul className="flex max-h-32 flex-col gap-1 overflow-auto">
                {backups.map((backup) => (
                  <li key={backup.file} className="flex items-center justify-between gap-2 text-body-2-regular">
                    <span className="truncate text-text-primary">{backup.file}</span>
                    <span className="flex items-center gap-2">
                      <span className="text-caption-1-regular text-text-tertiary">
                        {Math.round(backup.size / 1024)} KB
                      </span>
                      <Button
                        variant="ghost"
                        size="xs"
                        disabled={restoreMutation.isPending || !detailsId}
                        onClick={() => {
                          if (detailsId) setConfirmRestore({ id: detailsId, file: backup.file });
                        }}
                      >
                        Restore
                      </Button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </ModalBody>
        <ModalFooter>
          <Button
            variant="secondary"
            size="small"
            disabled={decommissionMutation.isPending || !detailsId}
            onClick={() => {
              if (detailsId) setConfirmSuspend({ id: detailsId, purge: false });
            }}
          >
            Suspend server
          </Button>
          <Button variant="primary" size="small" onClick={() => setDetailsId(null)}>
            Close
          </Button>
        </ModalFooter>
      </Modal>

      <ConfirmDialog
        open={confirmRestore !== null}
        title="Restore backup?"
        description={`Current data will be replaced by "${confirmRestore?.file ?? ""}".`}
        confirmLabel="Restore backup"
        onCancel={() => setConfirmRestore(null)}
        onConfirm={() => {
          if (confirmRestore) restoreMutation.mutate({ id: confirmRestore.id, file: confirmRestore.file });
          setConfirmRestore(null);
        }}
      />
      <ConfirmDialog
        open={confirmSuspend !== null}
        title="Suspend this organization's server?"
        description="Data is kept and can be re-provisioned."
        confirmLabel="Suspend server"
        onCancel={() => setConfirmSuspend(null)}
        onConfirm={() => {
          if (confirmSuspend) decommissionMutation.mutate({ id: confirmSuspend.id, purge: confirmSuspend.purge });
          setConfirmSuspend(null);
        }}
      />
    </>
  );
}
