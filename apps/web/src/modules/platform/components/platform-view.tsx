"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiBuilding2Line, RiDatabase2Line, RiInboxLine, RiRefreshLine } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@workspace/ui/components/base/modal/modal";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import type {
  AnnouncementRow,
  DatabaseServerRow,
  ServiceHealthRow,
  InvoiceRow,
  MigrationRunRow,
  PlatformAuditRow,
  PlatformOrganization,
  ProductModuleRow,
  ProvisioningJobRow,
  SubscriptionRow,
  SupportCommentRow,
  SupportTicketRow,
  TenantModuleAssignmentRow,
} from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import {
  usePlatformAuditLogs,
  usePlatformDatabaseServers,
  usePlatformServiceHealth,
  usePlatformInvoices,
  usePlatformMigrationRuns,
  usePlatformModuleAssignments,
  usePlatformModules,
  usePlatformOrganizations,
  usePlatformProvisioningJobs,
  usePlatformAnnouncements,
  usePlatformSubscriptions,
  useSupportTicketComments,
  useSupportTickets,
} from "@workspace/api-client/hooks";

const DB_TONE: Record<string, StatusTone> = {
  active: "success",
  provisioning: "warning",
  pending: "warning",
  suspended: "danger",
  failed: "danger",
};

const EMPTY_FORM = {
  name: "",
  slug: "",
  admin_full_name: "",
  admin_email: "",
  admin_password: "",
};

export function PlatformView() {
  const queryClient = useQueryClient();
  const organizations = usePlatformOrganizations();
  const jobs = usePlatformProvisioningJobs();
  const migrations = usePlatformMigrationRuns();
  const servers = usePlatformDatabaseServers();
  const audit = usePlatformAuditLogs();
  const serviceHealth = usePlatformServiceHealth();
  const serviceRows: ServiceHealthRow[] = serviceHealth.data?.data ?? [];
  const subscriptions = usePlatformSubscriptions();
  const subscriptionRows: SubscriptionRow[] = subscriptions.data?.data ?? [];
  const [subscriptionEdit, setSubscriptionEdit] = useState<{
    tenantId: string;
    organisation: string;
    plan: string;
    status: string;
  } | null>(null);
  const serverRows: DatabaseServerRow[] = servers.data?.data ?? [];
  const migrationRows: MigrationRunRow[] = migrations.data?.data ?? [];
  const auditRows: PlatformAuditRow[] = audit.data?.data ?? [];

  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [detailsName, setDetailsName] = useState("");
  const [usage, setUsage] = useState<Record<string, unknown> | null>(null);
  const [events, setEvents] = useState<Array<{ id: number; event: string; created_at: string }>>([]);
  const [backups, setBackups] = useState<Array<{ file: string; size: number }>>([]);
  const [detailsBusy, setDetailsBusy] = useState(false);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["platform"] });
  const fail = (err: unknown) =>
    toast(err instanceof ApiError ? err.message : "Platform request failed");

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

  const createMutation = useMutation({
    mutationFn: () => api.createPlatformOrganization(form),
    onSuccess: () => {
      setCreateOpen(false);
      setForm(EMPTY_FORM);
      setFormError(null);
      toast("Organisation created and database provisioned");
      refresh();
    },
    onError: (err) =>
      setFormError(err instanceof ApiError ? err.message : "Unable to create organisation"),
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: "active" | "suspended" }) =>
      api.setPlatformOrganizationStatus(id, status),
    onSuccess: (_data, vars) => {
      toast(vars.status === "suspended" ? "Organisation suspended" : "Organisation activated");
      refresh();
    },
    onError: fail,
  });

  const provisionMutation = useMutation({
    mutationFn: (id: string) => api.provisionPlatformOrganization(id),
    onSuccess: () => {
      toast("Provisioning completed");
      refresh();
    },
    onError: fail,
  });

  const migrateMutation = useMutation({
    mutationFn: (id: string) => api.migratePlatformTenant(id),
    onSuccess: (result) => {
      toast(`Schema at version ${result.data.schema_version}`);
      refresh();
    },
    onError: fail,
  });

  const migrateAllMutation = useMutation({
    mutationFn: () => api.migrateAllPlatformTenants(),
    onSuccess: (result) => {
      toast(
        `Migrated ${result.data.migrated.length} tenant(s)` +
          (result.data.failed.length > 0 ? `, ${result.data.failed.length} failed` : ""),
      );
      refresh();
    },
    onError: fail,
  });

  const invoices = usePlatformInvoices();
  const modules = usePlatformModules();
  const assignments = usePlatformModuleAssignments();
  const invoiceRows: InvoiceRow[] = invoices.data?.data ?? [];
  const moduleRows: ProductModuleRow[] = modules.data?.data ?? [];
  const assignmentRows: TenantModuleAssignmentRow[] = assignments.data?.data ?? [];

  const moduleMutation = useMutation({
    mutationFn: ({ code, enabled }: { code: string; enabled: boolean }) =>
      api.setPlatformModuleEnabled(code, enabled),
    onSuccess: () => {
      toast("Module availability updated");
      refresh();
    },
    onError: fail,
  });

  const assignmentMutation = useMutation({
    mutationFn: ({ tenantId, code, enabled }: { tenantId: string; code: string; enabled: boolean }) =>
      api.setPlatformModuleAssignment(tenantId, code, enabled),
    onSuccess: () => {
      toast("Tenant module assignment updated");
      refresh();
    },
    onError: fail,
  });

  const tickets = useSupportTickets();
  const ticketRows: SupportTicketRow[] = tickets.data?.data ?? [];
  const [ticketForm, setTicketForm] = useState({ title: "", description: "", priority: "normal", category: "general" });
  const [ticketError, setTicketError] = useState<string | null>(null);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const comments = useSupportTicketComments(selectedTicketId);
  const commentRows: SupportCommentRow[] = comments.data?.data ?? [];
  const [commentText, setCommentText] = useState("");
  const [announcementForm, setAnnouncementForm] = useState({ title: "", body: "", kind: "announcement" });
  const announcements = usePlatformAnnouncements();
  const announcementRows: AnnouncementRow[] = announcements.data?.data ?? [];

  const createTicketMutation = useMutation({
    mutationFn: () => api.createSupportTicket(ticketForm),
    onSuccess: () => {
      setTicketForm({ title: "", description: "", priority: "normal", category: "general" });
      setTicketError(null);
      toast("Ticket created");
      refresh();
    },
    onError: (err) => setTicketError(err instanceof ApiError ? err.message : "Unable to create ticket"),
  });

  const updateTicketMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      api.updateSupportTicket(id, { status }),
    onSuccess: () => {
      toast("Ticket updated");
      refresh();
    },
    onError: fail,
  });

  const addCommentMutation = useMutation({
    mutationFn: () =>
      api.addSupportComment(selectedTicketId as string, { body: commentText, internal: false }),
    onSuccess: () => {
      setCommentText("");
      queryClient.invalidateQueries({ queryKey: ["platform", "support-comments", selectedTicketId] });
    },
    onError: fail,
  });

  const announcementMutation = useMutation({
    mutationFn: () => api.createPlatformAnnouncement(announcementForm),
    onSuccess: () => {
      setAnnouncementForm({ title: "", body: "", kind: "announcement" });
      toast("Announcement published");
      refresh();
    },
    onError: fail,
  });

  const subscriptionMutation = useMutation({
    mutationFn: () =>
      api.setPlatformSubscription(subscriptionEdit!.tenantId, {
        plan: subscriptionEdit!.plan,
        status: subscriptionEdit!.status,
      }),
    onSuccess: () => {
      toast("Subscription updated");
      setSubscriptionEdit(null);
      refresh();
    },
    onError: fail,
  });

  const retryJobMutation = useMutation({
    mutationFn: (id: string) => api.retryPlatformProvisioningJob(id),
    onSuccess: () => {
      toast("Provisioning retried");
      refresh();
    },
    onError: fail,
  });

  const backupMutation = useMutation({
    mutationFn: (id: string) => api.backupPlatformTenant(id),
    onSuccess: () => {
      toast("Backup created");
      if (detailsId) void loadDetails(detailsId);
    },
    onError: fail,
  });

  const restoreMutation = useMutation({
    mutationFn: ({ id, file }: { id: string; file: string }) =>
      api.restorePlatformTenant(id, file),
    onSuccess: () => toast("Backup restored"),
    onError: fail,
  });

  const decommissionMutation = useMutation({
    mutationFn: ({ id, purge }: { id: string; purge: boolean }) =>
      api.decommissionPlatformOrganization(id, purge),
    onSuccess: () => {
      toast("Organisation server suspended");
      setDetailsId(null);
      refresh();
    },
    onError: fail,
  });

  const rows = organizations.data?.data ?? [];
  const active = rows.filter((row) => row.status === "active").length;
  const suspended = rows.filter((row) => row.status === "suspended").length;
  const pending = rows.filter(
    (row) => row.db_status === "provisioning" || row.db_status === "pending",
  ).length;
  const failed = rows.filter((row) => row.db_status === "failed").length;

  const checkHealth = async (id: string) => {
    try {
      const result = await api.platformOrganizationHealth(id);
      toast(
        result.data.healthy
          ? `${result.data.database} is healthy`
          : `${result.data.database} is unreachable`,
      );
    } catch (err) {
      fail(err);
    }
  };

  const columns: DataTableColumn<PlatformOrganization>[] = [
    {
      id: "name",
      header: "Organisation",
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
        <StatusBadge tone={row.status === "active" ? "success" : "danger"}>{row.status}</StatusBadge>
      ),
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
          <Button variant="ghost" size="xs" onClick={() => openDetails(row)}>
            Details
          </Button>
          {row.db_status === "failed" || row.db_status === null ? (
            <Button
              variant="ghost"
              size="xs"
              leadingIcon={RiRefreshLine}
              disabled={provisionMutation.isPending}
              onClick={() => provisionMutation.mutate(row.id)}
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

  const jobRows = jobs.data?.data ?? [];
  const jobColumns: DataTableColumn<ProvisioningJobRow>[] = [
    {
      id: "organisation",
      header: "Organisation",
      isRowHeader: true,
      cell: (row) => row.organisation,
    },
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
        <span className="block max-w-64 truncate text-caption-1-regular text-text-error-primary">
          {row.error ?? "-"}
        </span>
      ),
    },
    {
      id: "actions",
      header: "",
      cell: (row) =>
        row.status === "failed" ? (
          <Button
            variant="ghost"
            size="xs"
            disabled={retryJobMutation.isPending}
            onClick={() => retryJobMutation.mutate(row.id)}
          >
            Retry
          </Button>
        ) : null,
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Platform"
        description="Manage customer organisations, their independent databases and lifecycles."
        actions={
          <Button
            variant="primary"
            size="small"
            leadingIcon={RiAddLine}
            onClick={() => setCreateOpen(true)}
          >
            Create organisation
          </Button>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: "Organisations", value: rows.length },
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

      <SectionCard
        title="Organisations"
        description="Each organisation runs on its own PostgreSQL server and database."
        action={
          <Button
            variant="secondary"
            size="xs"
            leadingIcon={RiRefreshLine}
            disabled={migrateAllMutation.isPending}
            onClick={() => migrateAllMutation.mutate()}
          >
            Migrate all
          </Button>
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
            aria-label="Organisations"
            columns={columns}
            rows={rows}
            rowId={(row) => row.id}
            empty={
              <EmptyState
                icon={RiBuilding2Line}
                title="No organisations yet"
                body="Create one to provision its database automatically."
              />
            }
          />
        )}
      </SectionCard>

      <SectionCard
        title="Provisioning history"
        description="Every provisioning attempt with its real step and outcome."
      >
        {jobs.isLoading ? (
          <div className="flex flex-col gap-3 p-5">
            <Skeleton shape="text" className="h-10 w-full" />
          </div>
        ) : (
          <DataTable<ProvisioningJobRow>
            aria-label="Provisioning jobs"
            columns={jobColumns}
            rows={jobRows}
            rowId={(row) => row.id}
            empty={<EmptyState icon={RiDatabase2Line} title="No provisioning runs yet" />}
          />
        )}
      </SectionCard>

      <SectionCard title="Subscriptions" description="Plan and lifecycle status per organisation.">
        {subscriptions.isLoading ? (
          <div className="p-5"><Skeleton shape="text" className="h-10 w-full" /></div>
        ) : subscriptionRows.length === 0 ? (
          <EmptyState icon={RiBuilding2Line} title="No subscriptions assigned" />
        ) : (
          <ul className="divide-y divide-separator-border">
            {subscriptionRows.map((subscription) => (
              <li key={subscription.tenant_id} className="flex items-center gap-3 px-5 py-2.5">
                <StatusBadge
                  tone={
                    subscription.status === "active"
                      ? "success"
                      : subscription.status === "trial"
                        ? "info"
                        : "warning"
                  }
                >
                  {subscription.status}
                </StatusBadge>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-2-medium text-text-primary">{subscription.organisation}</p>
                  <p className="text-caption-1-regular text-text-tertiary">Plan: {subscription.plan}</p>
                </div>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() =>
                    setSubscriptionEdit({
                      tenantId: subscription.tenant_id,
                      organisation: subscription.organisation,
                      plan: subscription.plan,
                      status: subscription.status,
                    })
                  }
                >
                  Manage
                </Button>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <SectionCard title="Microservices" description="Gateway and domain services on this platform.">
        {serviceHealth.isLoading ? (
          <div className="p-5"><Skeleton shape="text" className="h-10 w-full" /></div>
        ) : serviceHealth.isError ? (
          <ErrorState message="Service registry is unavailable." />
        ) : (
          <ul className="divide-y divide-separator-border">
            {serviceRows.map((service) => (
              <li key={service.service} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
                <StatusBadge tone="neutral">{service.service}</StatusBadge>
                <p className="text-caption-1-regular text-text-tertiary">
                  port {service.port} - {service.url}
                </p>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <SectionCard title="Database servers" description="Dedicated PostgreSQL server per organisation.">
        {servers.isLoading ? (
          <div className="p-5"><Skeleton shape="text" className="h-10 w-full" /></div>
        ) : serverRows.length === 0 ? (
          <EmptyState icon={RiDatabase2Line} title="No database servers registered" />
        ) : (
          <ul className="divide-y divide-separator-border">
            {serverRows.map((server) => (
              <li key={server.tenant_id} className="flex items-center gap-3 px-5 py-2.5">
                <StatusBadge tone={server.status === "active" ? "success" : server.status === "failed" ? "danger" : "warning"}>
                  {server.status}
                </StatusBadge>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-2-medium text-text-primary">{server.organisation}</p>
                  <p className="text-caption-1-regular text-text-tertiary">
                    {server.provider} - {server.host}:{server.port}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <SectionCard title="Tenant migrations" description="Schema version per tenant migration run.">
        {migrations.isLoading ? (
          <div className="p-5"><Skeleton shape="text" className="h-10 w-full" /></div>
        ) : migrationRows.length === 0 ? (
          <EmptyState icon={RiRefreshLine} title="No migration runs yet" />
        ) : (
          <ul className="divide-y divide-separator-border">
            {migrationRows.slice(0, 10).map((run) => (
              <li key={run.id} className="flex items-center gap-3 px-5 py-2.5">
                <StatusBadge tone={run.status === "succeeded" ? "success" : run.status === "failed" ? "danger" : "warning"}>
                  {run.status}
                </StatusBadge>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-2-medium text-text-primary">{run.organisation}</p>
                  <p className="text-caption-1-regular text-text-tertiary">
                    {run.from_version ?? "?"} to {run.to_version ?? "?"}
                    {run.error ? ` - ${run.error}` : ""}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <SectionCard title="Platform audit" description="Privileged platform actions, newest first.">
        {audit.isLoading ? (
          <div className="p-5"><Skeleton shape="text" className="h-10 w-full" /></div>
        ) : auditRows.length === 0 ? (
          <EmptyState icon={RiInboxLine} title="No platform activity yet" />
        ) : (
          <ul className="divide-y divide-separator-border">
            {auditRows.slice(0, 10).map((entry) => (
              <li key={entry.id} className="flex items-center gap-3 px-5 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-2-medium text-text-primary">{entry.action}</p>
                  <p className="text-caption-1-regular text-text-tertiary">
                    {entry.target_type} {entry.target_id ?? ""} - {new Date(entry.created_at).toLocaleString()}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <SectionCard
        title="Invoices"
        description="Manual billing ledger until a payment provider is configured. Amounts stay in exact decimals."
      >
        {invoices.isLoading ? (
          <div className="p-5"><Skeleton shape="text" className="h-10 w-full" /></div>
        ) : invoiceRows.length === 0 ? (
          <EmptyState icon={RiInboxLine} title="No invoices yet" />
        ) : (
          <ul className="divide-y divide-separator-border">
            {invoiceRows.map((invoice) => (
              <li key={invoice.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
                <StatusBadge tone={invoice.status === "paid" ? "success" : invoice.status === "failed" ? "danger" : "warning"}>
                  {invoice.status}
                </StatusBadge>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-2-medium text-text-primary">{invoice.organisation}</p>
                  <p className="text-caption-1-regular text-text-tertiary">
                    {invoice.plan} - {invoice.currency} {invoice.amount} - {invoice.provider}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <SectionCard title="Product modules" description="Global availability and per-tenant assignments.">
        {modules.isLoading ? (
          <div className="p-5"><Skeleton shape="text" className="h-10 w-full" /></div>
        ) : (
          <ul className="divide-y divide-separator-border">
            {moduleRows.map((module) => (
              <li key={module.code} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
                <StatusBadge tone={module.enabled ? "success" : "neutral"}>
                  {module.enabled ? "enabled" : "disabled"}
                </StatusBadge>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-2-medium text-text-primary">{module.name}</p>
                  <p className="text-caption-1-regular text-text-tertiary">
                    {module.code} - v{module.version} - {module.description}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={moduleMutation.isPending}
                  onClick={() => moduleMutation.mutate({ code: module.code, enabled: !module.enabled })}
                >
                  {module.enabled ? "Disable" : "Enable"}
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="border-t border-separator-border">
          {assignmentRows.length === 0 ? (
            <p className="px-5 py-3 text-body-2-regular text-text-secondary">No tenant assignments yet.</p>
          ) : (
            <ul className="divide-y divide-separator-border">
              {assignmentRows.map((assignment) => (
                <li key={`${assignment.tenant_id}-${assignment.module_code}`} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
                  <StatusBadge tone={assignment.enabled ? "success" : "neutral"}>
                    {assignment.enabled ? "assigned" : "revoked"}
                  </StatusBadge>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-body-2-medium text-text-primary">
                      {assignment.organisation} - {assignment.module_code}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={assignmentMutation.isPending}
                    onClick={() =>
                      assignmentMutation.mutate({
                        tenantId: assignment.tenant_id,
                        code: assignment.module_code,
                        enabled: !assignment.enabled,
                      })
                    }
                  >
                    {assignment.enabled ? "Revoke" : "Assign"}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SectionCard>

      <SectionCard title="Support tickets" description="Tenant issues tracked by the platform team.">
        {tickets.isLoading ? (
          <div className="flex flex-col gap-3 p-5">
            <Skeleton shape="text" className="h-10 w-full" />
            <Skeleton shape="text" className="h-10 w-full" />
          </div>
        ) : ticketRows.length === 0 ? (
          <EmptyState icon={RiInboxLine} title="No support tickets yet" />
        ) : (
          <ul className="divide-y divide-separator-border">
            {ticketRows.map((ticket) => (
              <li key={ticket.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
                <StatusBadge
                  tone={
                    ticket.status === "closed" || ticket.status === "resolved"
                      ? "success"
                      : ticket.priority === "urgent"
                        ? "danger"
                        : "warning"
                  }
                >
                  {ticket.status}
                </StatusBadge>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-2-medium text-text-primary">{ticket.title}</p>
                  <p className="text-caption-1-regular text-text-tertiary">
                    {ticket.organisation ?? "Platform"} - {ticket.category} - {ticket.priority}
                    {ticket.assignee ? ` - ${ticket.assignee}` : ""}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => setSelectedTicketId(selectedTicketId === ticket.id ? null : ticket.id)}
                >
                  {selectedTicketId === ticket.id ? "Hide" : "Comments"}
                </Button>
                {ticket.status !== "closed" && (
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={updateTicketMutation.isPending}
                    onClick={() => updateTicketMutation.mutate({ id: ticket.id, status: "resolved" })}
                  >
                    Resolve
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {selectedTicketId && (
          <div className="flex flex-col gap-3 border-t border-separator-border p-5">
            <p className="text-body-2-medium text-text-primary">Comments</p>
            {comments.isLoading ? (
              <Skeleton shape="text" className="w-2/3" />
            ) : commentRows.length === 0 ? (
              <p className="text-body-2-regular text-text-secondary">No comments yet.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {commentRows.map((comment) => (
                  <li key={comment.id} className="rounded-xl border border-border-button-default p-3">
                    <p className="text-body-2-regular text-text-primary">{comment.body}</p>
                    <p className="text-caption-1-regular text-text-tertiary">
                      {comment.author} - {new Date(comment.created_at).toLocaleString()}
                      {comment.internal ? " - internal" : ""}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap items-end gap-2">
              <Input
                label="Add a comment"
                value={commentText}
                onChange={setCommentText}
                className="min-w-64 flex-1"
              />
              <Button
                variant="secondary"
                size="small"
                disabled={!commentText.trim() || addCommentMutation.isPending}
                onClick={() => addCommentMutation.mutate()}
              >
                Post
              </Button>
            </div>
          </div>
        )}
        <div className="flex flex-col gap-3 border-t border-separator-border p-5">
          {ticketError && <p role="alert" className="text-body-2-medium text-text-error-primary">{ticketError}</p>}
          <Input label="New ticket title" value={ticketForm.title} onChange={(value) => setTicketForm((state) => ({ ...state, title: value }))} />
          <Input
            label="Description"
            value={ticketForm.description}
            onChange={(value) => setTicketForm((state) => ({ ...state, description: value }))}
          />
          <div className="flex flex-wrap items-end gap-2">
            <Button
              variant="primary"
              size="small"
              disabled={!ticketForm.title.trim() || createTicketMutation.isPending}
              onClick={() => createTicketMutation.mutate()}
            >
              {createTicketMutation.isPending ? "Creating..." : "Create ticket"}
            </Button>
          </div>
        </div>
      </SectionCard>

      <SectionCard title="Announcements & maintenance" description="Platform-wide notices for every tenant.">
        {announcements.isLoading ? (
          <div className="p-5"><Skeleton shape="text" className="h-10 w-full" /></div>
        ) : announcementRows.length === 0 ? (
          <EmptyState icon={RiInboxLine} title="No announcements yet" />
        ) : (
          <ul className="divide-y divide-separator-border">
            {announcementRows.slice(0, 10).map((notice) => (
              <li key={notice.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
                <StatusBadge tone={notice.kind === "maintenance" ? "warning" : "info"}>{notice.kind}</StatusBadge>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-2-medium text-text-primary">{notice.title}</p>
                  {notice.body && <p className="text-caption-1-regular text-text-tertiary">{notice.body}</p>}
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-col gap-3 border-t border-separator-border p-5">
          <Input
            label="Announcement title"
            value={announcementForm.title}
            onChange={(value) => setAnnouncementForm((state) => ({ ...state, title: value }))}
          />
          <Input
            label="Body"
            value={announcementForm.body}
            onChange={(value) => setAnnouncementForm((state) => ({ ...state, body: value }))}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="small"
              disabled={!announcementForm.title.trim() || announcementMutation.isPending}
              onClick={() => announcementMutation.mutate()}
            >
              Publish
            </Button>
            <Button
              variant="ghost"
              size="small"
              disabled={announcementMutation.isPending}
              onClick={() => setAnnouncementForm((state) => ({ ...state, kind: "maintenance", title: state.title }))}
            >
              Mark as maintenance
            </Button>
          </div>
        </div>
      </SectionCard>

      <Modal size="sm" isOpen={subscriptionEdit !== null} onOpenChange={(open) => !open && setSubscriptionEdit(null)}>
        <ModalHeader
          title={subscriptionEdit?.organisation ?? "Subscription"}
          description="Plan and lifecycle status for this organisation."
        />
        <ModalBody className="flex flex-col gap-4 py-2">
          <Input
            label="Plan"
            value={subscriptionEdit?.plan ?? ""}
            onChange={(value) =>
              setSubscriptionEdit((state) => (state ? { ...state, plan: value } : state))
            }
          />
          <Select
            label="Status"
            selectedKey={subscriptionEdit?.status ?? "active"}
            onSelectionChange={(key) =>
              setSubscriptionEdit((state) => (state ? { ...state, status: String(key) } : state))
            }
          >
            {["active", "trial", "suspended", "expired"].map((status) => (
              <SelectItem key={status} id={status} textValue={status}>
                {status}
              </SelectItem>
            ))}
          </Select>
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" size="small" onClick={() => setSubscriptionEdit(null)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="small"
            disabled={subscriptionMutation.isPending || !subscriptionEdit?.plan.trim()}
            onClick={() => subscriptionMutation.mutate()}
          >
            {subscriptionMutation.isPending ? "Saving..." : "Save"}
          </Button>
        </ModalFooter>
      </Modal>

      <Modal size="md" isOpen={createOpen} onOpenChange={setCreateOpen}>
        <ModalHeader
          title="Create organisation"
          description="A dedicated PostgreSQL server and database are provisioned automatically for this organisation."
        />
        <ModalBody className="flex flex-col gap-4 py-2">
          {formError && <p className="text-body-2-regular text-text-error-primary">{formError}</p>}
          <div className="rounded-xl border border-separator-border bg-background-secondary-default p-3">
            <p className="text-caption-1-regular text-text-tertiary">Infrastructure configuration</p>
            <dl className="mt-2 flex flex-col gap-1 text-body-2-regular text-text-primary">
              <div className="flex justify-between gap-4">
                <dt>Provision a new dedicated PostgreSQL server</dt>
                <dd className="text-state-success-text">Enabled</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt>Database isolation</dt>
                <dd>Dedicated server</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt>Provisioning status</dt>
                <dd>
                  {createMutation.isPending
                    ? "Provisioning server, database and schema..."
                    : "Idle"}
                </dd>
              </div>
            </dl>
          </div>
          <Input
            label="Organisation name"
            value={form.name}
            onChange={(value) => setForm((state) => ({ ...state, name: value }))}
            placeholder="Dorcas Technologies"
          />
          <Input
            label="Slug"
            value={form.slug}
            onChange={(value) => setForm((state) => ({ ...state, slug: value }))}
            hint="Lowercase letters, digits and hyphens. Used to derive the database name."
            placeholder="dorcas"
          />
          <Input
            label="Administrator name"
            value={form.admin_full_name}
            onChange={(value) => setForm((state) => ({ ...state, admin_full_name: value }))}
          />
          <Input
            label="Administrator email"
            type="email"
            value={form.admin_email}
            onChange={(value) => setForm((state) => ({ ...state, admin_email: value }))}
            placeholder="admin@dorcas.com"
          />
          <Input
            label="Administrator password"
            type="password"
            value={form.admin_password}
            onChange={(value) => setForm((state) => ({ ...state, admin_password: value }))}
            hint="At least 12 characters."
          />
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" size="small" onClick={() => setCreateOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="small"
            leadingIcon={RiDatabase2Line}
            disabled={
              createMutation.isPending ||
              !form.name.trim() ||
              !form.slug.trim() ||
              !form.admin_email.trim() ||
              form.admin_password.length < 12
            }
            onClick={() => createMutation.mutate()}
          >
            {createMutation.isPending ? "Provisioning..." : "Create and provision"}
          </Button>
        </ModalFooter>
      </Modal>

      <Modal size="lg" isOpen={detailsId !== null} onOpenChange={(open) => !open && setDetailsId(null)}>
        <ModalHeader
          title={`${detailsName} server`}
          description="Dedicated PostgreSQL server: usage, events and lifecycle."
        />
        <ModalBody className="flex flex-col gap-4 py-2">
          {detailsBusy && (
            <p className="text-body-2-regular text-text-tertiary">Loading server details...</p>
          )}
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
                [
                  "Schema version",
                  usage.schema_version !== undefined ? String(usage.schema_version) : "-",
                ],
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
                    <span className="text-text-tertiary">
                      {new Date(event.created_at).toLocaleString()}
                    </span>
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
                  <li
                    key={backup.file}
                    className="flex items-center justify-between gap-2 text-body-2-regular"
                  >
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
                          if (
                            detailsId &&
                            window.confirm(`Restore ${backup.file}? Current data will be replaced.`)
                          ) {
                            restoreMutation.mutate({ id: detailsId, file: backup.file });
                          }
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
              if (
                detailsId &&
                window.confirm(
                  "Suspend this organisation's server? Data is kept and can be re-provisioned.",
                )
              ) {
                decommissionMutation.mutate({ id: detailsId, purge: false });
              }
            }}
          >
            Suspend server
          </Button>
          <Button variant="primary" size="small" onClick={() => setDetailsId(null)}>
            Close
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}
