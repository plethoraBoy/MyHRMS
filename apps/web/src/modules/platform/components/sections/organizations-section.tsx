"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiBuilding2Line, RiKey2Line, RiRefreshLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@workspace/ui/components/base/modal/modal";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { Pagination } from "@workspace/ui/components/base/pagination/pagination";
import { SearchField } from "@workspace/ui/components/base/search-field/search-field";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import type { PlatformOrganization } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { usePlatformOrganizations } from "@workspace/api-client/hooks";

import { toastApiError } from "../../lib/errors";
import { PLATFORM_TENANT_SLUG } from "@/lib/navigation/items";
import { detailHref } from "@/lib/native-target";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { Input } from "@workspace/ui/components/base/input/input";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Checkbox } from "@workspace/ui/components/base/checkbox/checkbox";
import { DB_TONE } from "../../lib/tones";
import { CreateOrganizationForm } from "./create-organization-form";

export function OrganizationsSection({ showStats = true }: { showStats?: boolean }) {
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const [statusFilter, setStatusFilter] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [planFilter, setPlanFilter] = useState("");
  const [dbStatusFilter, setDbStatusFilter] = useState(() => searchParams.get("db_status") ?? "");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search);
  const [page, setPage] = useState(1);
  const perPage = 25;
  const organizations = usePlatformOrganizations(
    {
      status: statusFilter || undefined,
      plan: planFilter || undefined,
      db_status: dbStatusFilter || undefined,
      search: debouncedSearch.trim() || undefined,
      page,
      per_page: perPage,
    },
    true,
    // This admin table is a live ops screen; the 500-row copy below is not.
    5000,
  );
  const allOrganizations = usePlatformOrganizations({ per_page: 500 });
  const rows = organizations.data?.data ?? [];
  const total = organizations.data?.meta?.total ?? rows.length;

  const [createOpen, setCreateOpen] = useState(false);
  const [retryOrganization, setRetryOrganization] = useState<PlatformOrganization | null>(null);
  const [adminOrganization, setAdminOrganization] = useState<PlatformOrganization | null>(null);
  const [adminEmail, setAdminEmail] = useState("");
  const [adminName, setAdminName] = useState("");
  const [adminPassword, setAdminPassword] = useState("");

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["platform"] });
  const fail = (err: unknown) => toastApiError(err, "Platform request failed");

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: "active" | "suspended" }) =>
      api.setPlatformOrganizationStatus(id, status),
    onSuccess: (_data, vars) => {
      toast.success(vars.status === "suspended" ? "Organization suspended." : "Organization activated.");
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

  const adminMutation = useMutation({
    mutationFn: (vars: { tenant_slug: string; new_email?: string; full_name?: string; new_password?: string }) =>
      api.platformUpdateTenantAdmin(vars),
    onSuccess: (result) => {
      toast.success(`Administrator updated: ${result.data.email}.`);
      setAdminOrganization(null);
      setAdminEmail("");
      setAdminName("");
      setAdminPassword("");
      refresh();
    },
    onError: fail,
  });

  const migrateAllMutation = useMutation({
    mutationFn: () => api.migrateAllPlatformTenants(),
    onSuccess: (result) => {
      const migrated = result.data.migrated.length;
      const parts = [`Migrated ${migrated} ${migrated === 1 ? "tenant" : "tenants"}`];
      if (result.data.failed.length > 0) {
        parts.push(`${result.data.failed.length} failed`);
      }
      toast.success(parts.join(", "));
      refresh();
    },
    onError: fail,
  });

  const allRows = allOrganizations.data?.data ?? [];
  const visibleRows = rows;
  const active = allRows.filter((row) => row.status === "active").length;
  const suspended = allRows.filter((row) => row.status === "suspended").length;
  const pending = allRows.filter((row) => row.db_status === "provisioning" || row.db_status === "pending").length;
  const failed = allRows.filter((row) => row.db_status === "failed").length;
  const planOptions = [...new Set(allRows.map((row) => row.plan).filter((p): p is string => Boolean(p)))].sort();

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

  const toggleSelected = (id: string) =>
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const bulkStatus = useMutation({
    mutationFn: async (status: "active" | "suspended") => {
      const results = await Promise.allSettled(
        selectedIds.map((id) => api.setPlatformOrganizationStatus(id, status)),
      );
      const failed = results.filter((r) => r.status === "rejected").length;
      return { ok: results.length - failed, failed };
    },
    onSuccess: (result, status) => {
      toast.success(
        `${result.ok} ${result.ok === 1 ? "organization" : "organizations"} ${status === "suspended" ? "suspended" : "activated"}` +
          (result.failed > 0 ? ` · ${result.failed} failed` : ""),
      );
      setSelectedIds([]);
      refresh();
    },
    onError: fail,
  });

  const columns: DataTableColumn<PlatformOrganization>[] = [
    {
      id: "select",
      header: "",
      cell: (row) =>
        row.slug === PLATFORM_TENANT_SLUG ? (
          <span className="text-caption-1-regular text-text-tertiary">—</span>
        ) : (
          <Checkbox
            aria-label={`Select ${row.name}`}
            isSelected={selectedIds.includes(row.id)}
            onChange={() => toggleSelected(row.id)}
          />
        ),
    },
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
      cell: (row) => (
        <StatusBadge tone={row.status === "active" ? "success" : row.status === "suspended" ? "warning" : "neutral"}>
          <span className="capitalize">{row.status}</span>
        </StatusBadge>
      ),
    },
    {
      id: "database",
      header: "Database",
      cell: (row) => (
        <div className="flex flex-col">
          <span className="text-body-2-regular text-text-primary">
            {row.slug === PLATFORM_TENANT_SLUG ? "Master database" : (row.db_name ?? "not provisioned")}
          </span>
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
          <StatusBadge tone={DB_TONE[row.db_status] ?? "neutral"}>
            <span className="capitalize">{row.db_status}</span>
          </StatusBadge>
        ) : (
          <span className="text-text-tertiary">-</span>
        ),
    },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <div className="flex flex-wrap items-center justify-end gap-1">
          <Link
            href={detailHref("/platform/organizations", row.id)}
            className="rounded-lg px-2 py-1 text-body-2-medium text-text-secondary underline-offset-2 outline-none hover:text-text-primary hover:underline focus-visible:ring-2 focus-visible:ring-border-focus-ring"
          >
            Open
          </Link>
          {row.slug === PLATFORM_TENANT_SLUG ? null : row.db_status === "failed" || row.db_status === null ? (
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
              <Button variant="secondary" size="xs" onClick={() => checkHealth(row.id)}>
                Health
              </Button>
              <Button
                variant="secondary"
                size="xs"
                disabled={migrateMutation.isPending}
                onClick={() => migrateMutation.mutate(row.id)}
              >
                Migrate
              </Button>
              {row.db_status === "active" && row.status === "active" ? (
                <Button
                  variant="ghost"
                  size="xs"
                  leadingIcon={RiKey2Line}
                  disabled={adminMutation.isPending}
                  onClick={() => {
                    setAdminOrganization(row);
                    setAdminEmail("");
                    setAdminName("");
                    setAdminPassword("");
                  }}
                >
                  Edit admin
                </Button>
              ) : null}
            </>
          )}
          {row.slug !== "platform" && row.slug !== "default" ? (
            <Button
              variant={row.status === "active" ? "danger" : "ghost"}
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
            { label: "Organizations", value: allRows.length },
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
        description="Each organization has its own database on the shared PostgreSQL server."
        action={
          <div className="flex items-center gap-2">
            {selectedIds.length > 0 && (
              <>
                <span className="text-caption-1-medium text-text-secondary">{selectedIds.length} selected</span>
                <Button variant="secondary" size="xs" disabled={bulkStatus.isPending} onClick={() => bulkStatus.mutate("suspended")}>
                  Suspend selected
                </Button>
                <Button variant="secondary" size="xs" disabled={bulkStatus.isPending} onClick={() => bulkStatus.mutate("active")}>
                  Activate selected
                </Button>
              </>
            )}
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
          <ErrorState
            message="Platform administration requires the super admin role."
            retry={
              <Button variant="secondary" size="small" onClick={() => void organizations.refetch()}>
                Try again
              </Button>
            }
          />
        ) : (
          <DataTable<PlatformOrganization>
            flush
            aria-label="Organizations"
            columns={columns}
            rows={visibleRows}
            toolbar={
              <>
                <SearchField
                  aria-label="Search organizations"
                  placeholder="Search name, slug or database"
                  value={search}
                  onChange={(v) => {
                    setSearch(v);
                    setPage(1);
                  }}
                  size="small"
                  className="min-w-56 flex-1"
                />
                <Select
                  aria-label="Status"
                  placeholder="All statuses"
                  selectedKey={statusFilter || null}
                  onSelectionChange={(key) => {
                    setStatusFilter(key ? String(key) : "");
                    setPage(1);
                  }}
                  className="w-40"
                >
                  <SelectItem id="active">Active</SelectItem>
                  <SelectItem id="suspended">Suspended</SelectItem>
                </Select>
                <Select
                  aria-label="Plan"
                  placeholder="All plans"
                  selectedKey={planFilter || null}
                  onSelectionChange={(key) => {
                    setPlanFilter(key ? String(key) : "");
                    setPage(1);
                  }}
                  className="w-40"
                >
                  {planOptions.map((plan) => (
                    <SelectItem key={plan} id={plan}>
                      {plan}
                    </SelectItem>
                  ))}
                </Select>
                <Select
                  aria-label="Database status"
                  placeholder="All database statuses"
                  selectedKey={dbStatusFilter || null}
                  onSelectionChange={(key) => {
                    setDbStatusFilter(key ? String(key) : "");
                    setPage(1);
                  }}
                  className="w-48"
                >
                  {["active", "provisioning", "failed", "suspended"].map((s) => (
                    <SelectItem key={s} id={s}>
                      <span className="capitalize">{s}</span>
                    </SelectItem>
                  ))}
                </Select>
              </>
            }
            onResetFilters={() => {
              setSearch("");
              setStatusFilter("");
              setPlanFilter("");
              setDbStatusFilter("");
              setPage(1);
            }}
            filtersActive={Boolean(search || statusFilter || planFilter || dbStatusFilter)}
            footer={
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-caption-1-regular text-text-tertiary">
                  {total} {total === 1 ? "organization" : "organizations"}
                </span>
                <Pagination
                  page={page}
                  totalPages={Math.max(1, Math.ceil(total / perPage))}
                  onChange={setPage}
                  aria-label="Organization pages"
                  className="w-auto"
                />
              </div>
            }
            rowId={(row) => row.id}
            empty={
              <EmptyState
                icon={RiBuilding2Line}
                title="No organizations match"
                body="Adjust search or filters, or create one to provision its database automatically."
              />
            }
          />
        )}
      </SectionCard>

      <Modal size="md" isOpen={createOpen} onOpenChange={setCreateOpen}>
        <ModalHeader
          title="Create organization"
          description="A dedicated database is provisioned automatically on the shared PostgreSQL server for this organization."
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

      <Modal
        size="md"
        isOpen={adminOrganization !== null}
        onOpenChange={(open) => !open && setAdminOrganization(null)}
      >
        <ModalHeader
          title="Edit administrator"
          description={
            adminOrganization
              ? `Correct the initial administrator account of ${adminOrganization.name} (${adminOrganization.slug}). Leave a field empty to keep its current value.`
              : ""
          }
        />
        <ModalBody className="flex flex-col gap-4 py-2">
          <Input label="Email" type="email" value={adminEmail} onChange={setAdminEmail} placeholder="Leave empty to keep the current email" />
          <Input label="Full name" value={adminName} onChange={setAdminName} placeholder="Leave empty to keep the current name" />
          <Input
            label="New password"
            type="password"
            value={adminPassword}
            onChange={setAdminPassword}
            hint="Optional. At least 12 characters; their existing sessions are revoked."
          />
        </ModalBody>
        <ModalFooter>
          <Button
            variant="primary"
            size="small"
            disabled={
              !adminOrganization ||
              adminMutation.isPending ||
              (adminPassword.length > 0 && adminPassword.length < 12) ||
              (!adminEmail.trim() && !adminName.trim() && adminPassword.length === 0)
            }
            onClick={() => {
              if (!adminOrganization) return;
              const vars: { tenant_slug: string; new_email?: string; full_name?: string; new_password?: string } = {
                tenant_slug: adminOrganization.slug,
              };
              if (adminEmail.trim()) vars.new_email = adminEmail.trim();
              if (adminName.trim()) vars.full_name = adminName.trim();
              if (adminPassword.length > 0) vars.new_password = adminPassword;
              adminMutation.mutate(vars);
            }}
          >
            {adminMutation.isPending ? "Saving…" : "Save changes"}
          </Button>
        </ModalFooter>
      </Modal>
    </>
  );
}
