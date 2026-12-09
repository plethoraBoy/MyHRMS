"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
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
  DatabaseServerRow,
  InvoiceRow,
  PlatformOrganization,
  PlatformSettingRow,
  ProductModuleRow,
  ServiceHealthRow,
  ProvisioningJobRow,
  SubscriptionRow,
  SupportAccessGrantRow,
  SupportTicketRow,
  TenantModuleAssignmentRow,
} from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import {
  usePlatformAuditLogs,
  usePlatformDatabaseServers,
  usePlatformInvoices,
  usePlatformMigrationRuns,
  usePlatformModuleAssignments,
  usePlatformModules,
  usePlatformOrganizations,
  usePlatformProvisioningJobs,
  usePlatformSettings,
  useSupportAccessGrants,
  usePlatformServiceHealth,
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

export function OrganisationsView() {
  const queryClient = useQueryClient();
  const organizations = usePlatformOrganizations();
  const rows = organizations.data?.data ?? [];

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["platform"] });
  const fail = (err: unknown) => toast(err instanceof ApiError ? err.message : "Platform request failed");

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

  const checkHealth = async (id: string) => {
    try {
      const result = await api.platformOrganizationHealth(id);
      toast(result.data.healthy ? `${result.data.database} is healthy` : `${result.data.database} is unreachable`);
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
      cell: (row) => <StatusBadge tone={row.status === "active" ? "success" : "danger"}>{row.status}</StatusBadge>,
    },
    {
      id: "database",
      header: "Database",
      cell: (row) => (
        <div className="flex flex-col">
          <span className="text-body-2-regular text-text-primary">{row.db_name ?? "not provisioned"}</span>
          {row.last_error && (
            <span className="max-w-64 truncate text-caption-1-regular text-text-error-primary">{row.last_error}</span>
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
      id: "actions",
      header: "",
      cell: (row) => (
        <div className="flex flex-wrap items-center justify-end gap-1">
          {row.db_status === "failed" || row.db_status === null ? (
            <Button variant="ghost" size="xs" leadingIcon={RiRefreshLine} disabled={provisionMutation.isPending} onClick={() => provisionMutation.mutate(row.id)}>
              Provision
            </Button>
          ) : (
            <Button variant="ghost" size="xs" onClick={() => checkHealth(row.id)}>Health</Button>
          )}
          <Button
            variant="ghost"
            size="xs"
            disabled={statusMutation.isPending}
            onClick={() => statusMutation.mutate({ id: row.id, status: row.status === "active" ? "suspended" : "active" })}
          >
            {row.status === "active" ? "Suspend" : "Activate"}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Organisations" description="Every customer tenant, its dedicated server and lifecycle status." />
      <SectionCard title="All organisations">
        {organizations.isLoading ? (
          <div className="flex flex-col gap-3 p-5"><Skeleton shape="text" className="h-10 w-full" /><Skeleton shape="text" className="h-10 w-full" /></div>
        ) : organizations.isError ? (
          <ErrorState message="Platform administration requires the platform super admin." />
        ) : (
          <DataTable<PlatformOrganization>
            aria-label="Organisations"
            columns={columns}
            rows={rows}
            rowId={(row) => row.id}
            empty={<EmptyState icon={RiBuilding2Line} title="No organisations yet" />}
          />
        )}
      </SectionCard>
    </div>
  );
}

export function OrganisationsNewView() {
  const router = useRouter();
  const [form, setForm] = useState({ name: "", slug: "", admin_email: "", admin_full_name: "", admin_password: "" });
  const [error, setError] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () => api.createPlatformOrganization(form),
    onSuccess: () => router.replace("/platform/organizations"),
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create organisation"),
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Create organisation" description="A dedicated PostgreSQL server and database are provisioned automatically." />
      <SectionCard title="Organisation">
        <div className="flex flex-col gap-4 p-5">
          {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          <Input label="Organisation name" value={form.name} onChange={(v) => setForm((s) => ({ ...s, name: v }))} placeholder="Acme Technologies" />
          <Input label="Workspace slug" value={form.slug} onChange={(v) => setForm((s) => ({ ...s, slug: v }))} hint="Lowercase letters, digits and hyphens. Used for sign-in and database naming." placeholder="acme" />
          <Input label="Administrator name" value={form.admin_full_name} onChange={(v) => setForm((s) => ({ ...s, admin_full_name: v }))} />
          <Input label="Administrator email" type="email" value={form.admin_email} onChange={(v) => setForm((s) => ({ ...s, admin_email: v }))} placeholder="admin@acme.com" />
          <Input label="Administrator password" type="password" value={form.admin_password} onChange={(v) => setForm((s) => ({ ...s, admin_password: v }))} hint="At least 12 characters." />
          <div>
            <Button variant="primary" size="small" leadingIcon={RiAddLine} disabled={create.isPending || !form.name.trim() || !form.slug.trim() || !form.admin_email.trim() || form.admin_password.length < 12} onClick={() => create.mutate()}>
              {create.isPending ? "Provisioning..." : "Create and provision"}
            </Button>
          </div>
        </div>
      </SectionCard>
    </div>
  );
}

export function InfrastructureView() {
  const queryClient = useQueryClient();
  const servers = usePlatformDatabaseServers();
  const rows: DatabaseServerRow[] = servers.data?.data ?? [];
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["platform"] });

  const migrateAll = useMutation({
    mutationFn: () => api.migrateAllPlatformTenants(),
    onSuccess: (result) => {
      toast(`Migrated ${result.data.migrated.length} tenant(s)` + (result.data.failed.length > 0 ? `, ${result.data.failed.length} failed` : ""));
      refresh();
    },
    onError: (err) => toast(err instanceof ApiError ? err.message : "Migration failed"),
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Infrastructure"
        description="Dedicated PostgreSQL сервера per organisation and provisioning jobs."
        actions={
          <Button variant="secondary" size="small" leadingIcon={RiRefreshLine} disabled={migrateAll.isPending} onClick={() => migrateAll.mutate()}>
            Migrate all tenants
          </Button>
        }
      />
      <SectionCard title="Database servers" description="One dedicated server per organisation.">
        {servers.isLoading ? (
          <div className="p-5"><Skeleton shape="text" className="h-10 w-full" /></div>
        ) : rows.length === 0 ? (
          <EmptyState icon={RiDatabase2Line} title="No database servers registered" />
        ) : (
          <ul className="divide-y divide-separator-border">
            {rows.map((server) => (
              <li key={server.tenant_id} className="flex items-center gap-3 px-5 py-2.5">
                <StatusBadge tone={server.status === "active" ? "success" : server.status === "failed" ? "danger" : "warning"}>{server.status}</StatusBadge>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-2-medium text-text-primary">{server.organisation}</p>
                  <p className="text-caption-1-regular text-text-tertiary">{server.provider} - {server.host}:{server.port}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </div>
  );
}

export function ProvisioningJobsView() {
  const queryClient = useQueryClient();
  const jobs = usePlatformProvisioningJobs();
  const rows: ProvisioningJobRow[] = jobs.data?.data ?? [];
  const retry = useMutation({
    mutationFn: (id: string) => api.retryPlatformProvisioningJob(id),
    onSuccess: () => { toast("Provisioning retried"); queryClient.invalidateQueries({ queryKey: ["platform"] }); },
    onError: (err) => toast(err instanceof ApiError ? err.message : "Retry failed"),
  });

  const columns: DataTableColumn<ProvisioningJobRow>[] = [
    { id: "organisation", header: "Organisation", isRowHeader: true, cell: (row) => row.organisation },
    {
      id: "status",
      header: "Status",
      cell: (row) => <StatusBadge tone={row.status === "succeeded" ? "success" : row.status === "failed" ? "danger" : "warning"}>{row.status}</StatusBadge>,
    },
    { id: "step", header: "Step", cell: (row) => row.step },
    { id: "attempts", header: "Attempt", cell: (row) => row.attempts },
    {
      id: "error",
      header: "Error",
      cell: (row) => <span className="block max-w-64 truncate text-caption-1-regular text-text-error-primary">{row.error ?? "-"}</span>,
    },
    {
      id: "actions",
      header: "",
      cell: (row) =>
        row.status === "failed" ? (
          <Button variant="ghost" size="xs" disabled={retry.isPending} onClick={() => retry.mutate(row.id)}>Retry</Button>
        ) : null,
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Provisioning jobs" description="Every provisioning attempt with its real step and outcome." />
      <SectionCard title="Jobs">
        {jobs.isLoading ? (
          <div className="p-5"><Skeleton shape="text" className="h-10 w-full" /></div>
        ) : (
          <DataTable<ProvisioningJobRow> aria-label="Provisioning jobs" columns={columns} rows={rows} rowId={(row) => row.id} empty={<EmptyState icon={RiDatabase2Line} title="No provisioning runs yet" />} />
        )}
      </SectionCard>
    </div>
  );
}

export function MigrationsView() {
  const migrations = usePlatformMigrationRuns();
  const rows = migrations.data?.data ?? [];
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Database migrations" description="Schema version per tenant migration run." />
      <SectionCard title="Runs">
        {migrations.isLoading ? (
          <div className="p-5"><Skeleton shape="text" className="h-10 w-full" /></div>
        ) : rows.length === 0 ? (
          <EmptyState icon={RiRefreshLine} title="No migration runs yet" />
        ) : (
          <ul className="divide-y divide-separator-border">
            {rows.slice(0, 50).map((run) => (
              <li key={run.id} className="flex items-center gap-3 px-5 py-2.5">
                <StatusBadge tone={run.status === "succeeded" ? "success" : run.status === "failed" ? "danger" : "warning"}>{run.status}</StatusBadge>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-2-medium text-text-primary">{run.organisation}</p>
                  <p className="text-caption-1-regular text-text-tertiary">{run.from_version ?? "?"} to {run.to_version ?? "?"}{run.error ? ` - ${run.error}` : ""}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </div>
  );
}

export function BillingView() {
  const queryClient = useQueryClient();
  const subscriptions = usePlatformSubscriptions();
  const invoices = usePlatformInvoices();
  const subscriptionRows: SubscriptionRow[] = subscriptions.data?.data ?? [];
  const invoiceRows: InvoiceRow[] = invoices.data?.data ?? [];
  const [edit, setEdit] = useState<{ tenantId: string; organisation: string; plan: string; status: string } | null>(null);
  const [invoiceForm, setInvoiceForm] = useState({ tenant_id: "", plan: "standard", amount: "", currency: "INR", status: "issued" });
  const [error, setError] = useState<string | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["platform"] });
  const fail = (err: unknown) => toast(err instanceof ApiError ? err.message : "Billing request failed");

  const saveSubscription = useMutation({
    mutationFn: () => api.setPlatformSubscription(edit!.tenantId, { plan: edit!.plan, status: edit!.status }),
    onSuccess: () => { toast("Subscription updated"); setEdit(null); refresh(); },
    onError: fail,
  });

  const createInvoice = useMutation({
    mutationFn: () => api.createPlatformInvoice({ ...invoiceForm, amount: invoiceForm.amount.trim() }),
    onSuccess: () => { setInvoiceForm({ tenant_id: "", plan: "standard", amount: "", currency: "INR", status: "issued" }); setError(null); toast("Invoice created"); refresh(); },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create invoice"),
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Billing" description="Subscription plans, tenant subscriptions and the manual invoice ledger." />
      <SectionCard title="Tenant subscriptions" description="Plan and lifecycle status per organisation.">
        {subscriptions.isLoading ? (
          <div className="p-5"><Skeleton shape="text" className="h-10 w-full" /></div>
        ) : subscriptionRows.length === 0 ? (
          <EmptyState icon={RiBuilding2Line} title="No subscriptions assigned" />
        ) : (
          <ul className="divide-y divide-separator-border">
            {subscriptionRows.map((subscription) => (
              <li key={subscription.tenant_id} className="flex items-center gap-3 px-5 py-2.5">
                <StatusBadge tone={subscription.status === "active" ? "success" : subscription.status === "trial" ? "info" : "warning"}>{subscription.status}</StatusBadge>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-2-medium text-text-primary">{subscription.organisation}</p>
                  <p className="text-caption-1-regular text-text-tertiary">Plan: {subscription.plan}</p>
                </div>
                <Button variant="ghost" size="xs" onClick={() => setEdit({ tenantId: subscription.tenant_id, organisation: subscription.organisation, plan: subscription.plan, status: subscription.status })}>Manage</Button>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <SectionCard title="Invoices" description="Manual billing ledger until a payment provider is configured. Amounts stay in exact decimals.">
        {invoices.isLoading ? (
          <div className="p-5"><Skeleton shape="text" className="h-10 w-full" /></div>
        ) : invoiceRows.length === 0 ? (
          <EmptyState icon={RiInboxLine} title="No invoices yet" />
        ) : (
          <ul className="divide-y divide-separator-border">
            {invoiceRows.map((invoice) => (
              <li key={invoice.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
                <StatusBadge tone={invoice.status === "paid" ? "success" : invoice.status === "failed" ? "danger" : "warning"}>{invoice.status}</StatusBadge>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-2-medium text-text-primary">{invoice.organisation}</p>
                  <p className="text-caption-1-regular text-text-tertiary">{invoice.plan} - {invoice.currency} {invoice.amount} - {invoice.provider}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-col gap-3 border-t border-separator-border p-5">
          {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          <Input label="Tenant id" value={invoiceForm.tenant_id} onChange={(v) => setInvoiceForm((s) => ({ ...s, tenant_id: v }))} placeholder="Tenant UUID" />
          <Input label="Plan" value={invoiceForm.plan} onChange={(v) => setInvoiceForm((s) => ({ ...s, plan: v }))} />
          <Input label="Amount" inputMode="decimal" value={invoiceForm.amount} onChange={(v) => setInvoiceForm((s) => ({ ...s, amount: v }))} placeholder="1499.00" />
          <div><Button variant="primary" size="small" disabled={createInvoice.isPending || !invoiceForm.tenant_id.trim() || !invoiceForm.amount.trim()} onClick={() => createInvoice.mutate()}>{createInvoice.isPending ? "Creating..." : "Create invoice"}</Button></div>
        </div>
      </SectionCard>

      <Modal size="sm" isOpen={edit !== null} onOpenChange={(open) => !open && setEdit(null)}>
        <ModalHeader title={edit?.organisation ?? "Subscription"} description="Plan and lifecycle status for this organisation." />
        <ModalBody className="flex flex-col gap-4 py-2">
          <Input label="Plan" value={edit?.plan ?? ""} onChange={(v) => setEdit((s) => (s ? { ...s, plan: v } : s))} />
          <Select label="Status" selectedKey={edit?.status ?? "active"} onSelectionChange={(key) => setEdit((s) => (s ? { ...s, status: String(key) } : s))}>
            {["active", "trial", "suspended", "expired"].map((status) => (
              <SelectItem key={status} id={status} textValue={status}>{status}</SelectItem>
            ))}
          </Select>
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" size="small" onClick={() => setEdit(null)}>Cancel</Button>
          <Button variant="primary" size="small" disabled={saveSubscription.isPending || !edit?.plan.trim()} onClick={() => saveSubscription.mutate()}>{saveSubscription.isPending ? "Saving..." : "Save"}</Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}

export function ModulesView() {
  const queryClient = useQueryClient();
  const modules = usePlatformModules();
  const assignments = usePlatformModuleAssignments();
  const moduleRows: ProductModuleRow[] = modules.data?.data ?? [];
  const assignmentRows: TenantModuleAssignmentRow[] = assignments.data?.data ?? [];
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["platform"] });
  const fail = (err: unknown) => toast(err instanceof ApiError ? err.message : "Module request failed");

  const moduleMutation = useMutation({
    mutationFn: ({ code, enabled }: { code: string; enabled: boolean }) => api.setPlatformModuleEnabled(code, enabled),
    onSuccess: () => { toast("Module availability updated"); refresh(); },
    onError: fail,
  });
  const assignmentMutation = useMutation({
    mutationFn: ({ tenantId, code, enabled }: { tenantId: string; code: string; enabled: boolean }) => api.setPlatformModuleAssignment(tenantId, code, enabled),
    onSuccess: () => { toast("Tenant module assignment updated"); refresh(); },
    onError: fail,
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Product modules" description="Global availability and per-tenant assignments for the seeded HR modules." />
      <SectionCard title="Registry">
        {modules.isLoading ? (
          <div className="p-5"><Skeleton shape="text" className="h-10 w-full" /></div>
        ) : (
          <ul className="divide-y divide-separator-border">
            {moduleRows.map((module) => (
              <li key={module.code} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
                <StatusBadge tone={module.enabled ? "success" : "neutral"}>{module.enabled ? "enabled" : "disabled"}</StatusBadge>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-2-medium text-text-primary">{module.name}</p>
                  <p className="text-caption-1-regular text-text-tertiary">{module.code} - v{module.version} - {module.description}</p>
                </div>
                <Button variant="ghost" size="xs" disabled={moduleMutation.isPending} onClick={() => moduleMutation.mutate({ code: module.code, enabled: !module.enabled })}>{module.enabled ? "Disable" : "Enable"}</Button>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
      <SectionCard title="Tenant assignments">
        {assignmentRows.length === 0 ? (
          <EmptyState icon={RiBuilding2Line} title="No tenant assignments yet" />
        ) : (
          <ul className="divide-y divide-separator-border">
            {assignmentRows.map((assignment) => (
              <li key={`${assignment.tenant_id}-${assignment.module_code}`} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
                <StatusBadge tone={assignment.enabled ? "success" : "neutral"}>{assignment.enabled ? "assigned" : "revoked"}</StatusBadge>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-2-medium text-text-primary">{assignment.organisation} - {assignment.module_code}</p>
                </div>
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={assignmentMutation.isPending}
                  onClick={() => assignmentMutation.mutate({ tenantId: assignment.tenant_id, code: assignment.module_code, enabled: !assignment.enabled })}
                >
                  {assignment.enabled ? "Revoke" : "Assign"}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </div>
  );
}

export function MonitoringView() {
  const health = usePlatformServiceHealth();
  const rows: ServiceHealthRow[] = health.data?.data ?? [];
  const healthyCount = rows.filter((s) => s.status === "healthy").length;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Monitoring" description="Live probe of every platform service (GET /health/live)." />
      <SectionCard
        title="Microservices"
        description={`${healthyCount} of ${rows.length} healthy at last probe.`}
      >
        {health.isLoading ? (
          <div className="p-5"><Skeleton shape="text" className="h-10 w-full" /></div>
        ) : health.isError ? (
          <ErrorState message="Service registry is unavailable." />
        ) : (
          <ul className="divide-y divide-separator-border">
            {rows.map((service) => (
              <li key={service.service} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
                <StatusBadge tone={service.status === "healthy" ? "success" : "danger"}>{service.status}</StatusBadge>
                <span className="text-body-2-medium text-text-primary">{service.service}</span>
                <p className="text-caption-1-regular text-text-tertiary">port {service.port} - {service.url}</p>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </div>
  );
}

export function SecurityView() {
  const audit = usePlatformAuditLogs();
  const rows = audit.data?.data ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Security & compliance" description="Platform audit log with full search across recorded actions." />
      <SectionCard title="Audit logs" description="Newest first. Every privileged platform action is recorded here.">
        {audit.isLoading ? (
          <div className="p-5"><Skeleton shape="text" className="h-10 w-full" /></div>
        ) : audit.isError ? (
          <ErrorState message="Audit log is unavailable." />
        ) : rows.length === 0 ? (
          <EmptyState icon={RiInboxLine} title="No platform activity yet" />
        ) : (
          <ul className="divide-y divide-separator-border">
            {rows.map((entry) => (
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
      <SectionCard title="Sessions" description="Your own refresh-token sessions live under Settings.">
        <div className="p-5">
          <p className="text-body-2-regular text-text-secondary">Manage active sessions and revocations from Settings -&gt; Sessions.</p>
        </div>
      </SectionCard>
    </div>
  );
}

export function SupportView() {
  const queryClient = useQueryClient();
  const tickets = useSupportTickets();
  const ticketRows: SupportTicketRow[] = tickets.data?.data ?? [];
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState("normal");
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const comments = useSupportTicketComments(selectedId);
  const commentRows = comments.data?.data ?? [];
  const [commentText, setCommentText] = useState("");
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["platform"] });
  const fail = (err: unknown) => toast(err instanceof ApiError ? err.message : "Support request failed");

  const create = useMutation({
    mutationFn: () => api.createSupportTicket({ title, description, priority }),
    onSuccess: () => { setTitle(""); setDescription(""); setError(null); toast("Ticket created"); refresh(); },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create ticket"),
  });
  const resolve = useMutation({
    mutationFn: (id: string) => api.updateSupportTicket(id, { status: "resolved" }),
    onSuccess: () => { toast("Ticket resolved"); refresh(); },
    onError: fail,
  });
  const addComment = useMutation({
    mutationFn: () => api.addSupportComment(selectedId as string, { body: commentText }),
    onSuccess: () => { setCommentText(""); queryClient.invalidateQueries({ queryKey: ["platform", "support-comments", selectedId] }); },
    onError: fail,
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Support" description="Tenant support tickets and internal notes." />
      <SectionCard title="Tickets">
        {tickets.isLoading ? (
          <div className="p-5"><Skeleton shape="text" className="h-10 w-full" /></div>
        ) : ticketRows.length === 0 ? (
          <EmptyState icon={RiInboxLine} title="No support tickets yet" />
        ) : (
          <ul className="divide-y divide-separator-border">
            {ticketRows.map((ticket) => (
              <li key={ticket.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
                <StatusBadge tone={ticket.status === "closed" || ticket.status === "resolved" ? "success" : ticket.priority === "urgent" ? "danger" : "warning"}>{ticket.status}</StatusBadge>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-2-medium text-text-primary">{ticket.title}</p>
                  <p className="text-caption-1-regular text-text-tertiary">{ticket.organisation ?? "Platform"} - {ticket.category} - {ticket.priority}</p>
                </div>
                <Button variant="ghost" size="xs" onClick={() => setSelectedId(selectedId === ticket.id ? null : ticket.id)}>{selectedId === ticket.id ? "Hide" : "Comments"}</Button>
                {ticket.status !== "closed" && (
                  <Button variant="ghost" size="xs" disabled={resolve.isPending} onClick={() => resolve.mutate(ticket.id)}>Resolve</Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {selectedId && (
          <div className="flex flex-col gap-3 border-t border-separator-border p-5">
            {comments.isLoading ? (
              <Skeleton shape="text" className="w-2/3" />
            ) : commentRows.length === 0 ? (
              <p className="text-body-2-regular text-text-secondary">No comments yet.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {commentRows.map((comment) => (
                  <li key={comment.id} className="rounded-xl border border-border-button-default p-3">
                    <p className="text-body-2-regular text-text-primary">{comment.body}</p>
                    <p className="text-caption-1-regular text-text-tertiary">{comment.author} - {new Date(comment.created_at).toLocaleString()}{comment.internal ? " - internal" : ""}</p>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap items-end gap-2">
              <Input label="Add a comment" value={commentText} onChange={setCommentText} className="min-w-64 flex-1" />
              <Button variant="secondary" size="small" disabled={!commentText.trim() || addComment.isPending} onClick={() => addComment.mutate()}>Post</Button>
            </div>
          </div>
        )}
        <div className="flex flex-col gap-3 border-t border-separator-border p-5">
          {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          <Input label="New ticket title" value={title} onChange={setTitle} />
          <Input label="Description" value={description} onChange={setDescription} />
          <div><Button variant="primary" size="small" disabled={!title.trim() || create.isPending} onClick={() => create.mutate()}>{create.isPending ? "Creating..." : "Create ticket"}</Button></div>
        </div>
      </SectionCard>
    </div>
  );
}

export function SupportAccessGrantsView() {
  const queryClient = useQueryClient();
  const grants = useSupportAccessGrants();
  const rows: SupportAccessGrantRow[] = grants.data?.data ?? [];
  const [tenantId, setTenantId] = useState("");
  const [reason, setReason] = useState("");
  const [minutes, setMinutes] = useState("60");
  const [error, setError] = useState<string | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["platform"] });
  const fail = (err: unknown) => toast(err instanceof ApiError ? err.message : "Support access request failed");

  const create = useMutation({
    mutationFn: () =>
      api.createSupportAccessGrant({
        tenant_id: tenantId.trim(),
        reason: reason.trim(),
        expires_in_minutes: Number(minutes),
      }),
    onSuccess: () => {
      setTenantId("");
      setReason("");
      setError(null);
      toast("Support access granted");
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create grant"),
  });

  const revoke = useMutation({
    mutationFn: (id: string) => api.revokeSupportAccessGrant(id),
    onSuccess: () => {
      toast("Support access revoked");
      refresh();
    },
    onError: fail,
  });

  const active = (grant: SupportAccessGrantRow) =>
    !grant.revoked_at && new Date(grant.expires_at).getTime() > Date.now();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Support access grants" description="Time-limited, reason-based access to a tenant for support work." />
      <SectionCard title="Grants" description="Expired or revoked grants are dead immediately; there is no implicit tenant access for platform users.">
        {grants.isLoading ? (
          <div className="p-5"><Skeleton shape="text" className="h-10 w-full" /></div>
        ) : rows.length === 0 ? (
          <EmptyState icon={RiInboxLine} title="No support access grants yet" />
        ) : (
          <ul className="divide-y divide-separator-border">
            {rows.map((grant) => (
              <li key={grant.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
                <StatusBadge tone={active(grant) ? "success" : "neutral"}>
                  {grant.revoked_at ? "revoked" : active(grant) ? "active" : "expired"}
                </StatusBadge>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-2-medium text-text-primary">{grant.organisation} - {grant.reason}</p>
                  <p className="text-caption-1-regular text-text-tertiary">
                    scopes: {grant.scopes.join(", ") || "tickets.view"} - until {new Date(grant.expires_at).toLocaleString()}
                  </p>
                </div>
                {active(grant) && (
                  <Button variant="ghost" size="xs" disabled={revoke.isPending} onClick={() => revoke.mutate(grant.id)}>
                    Revoke
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-col gap-3 border-t border-separator-border p-5">
          {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          <Input label="Tenant id" value={tenantId} onChange={setTenantId} placeholder="Tenant UUID" />
          <Input label="Reason (required)" value={reason} onChange={setReason} placeholder="Investigating payroll approval failure" />
          <Input label="Duration (minutes, 5-1440)" inputMode="numeric" value={minutes} onChange={setMinutes} />
          <div>
            <Button variant="primary" size="small" disabled={!tenantId.trim() || !reason.trim() || create.isPending} onClick={() => create.mutate()}>
              {create.isPending ? "Granting..." : "Grant support access"}
            </Button>
          </div>
        </div>
      </SectionCard>
    </div>
  );
}

export function SettingsPlatformView() {
  const queryClient = useQueryClient();
  const settings = usePlatformSettings();
  const rows: PlatformSettingRow[] = settings.data?.data ?? [];
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () => api.setPlatformSetting(key.trim(), value),
    onSuccess: () => {
      setKey("");
      setValue("");
      setError(null);
      toast("Setting saved");
      queryClient.invalidateQueries({ queryKey: ["platform", "settings"] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to save setting"),
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Platform settings" description="Key/value configuration stored in the control plane database." />
      <SectionCard title="Stored settings" description="Secret-looking keys are refused; credentials stay in deployment configuration.">
        <div className="flex flex-col gap-3 p-5">
          {settings.isLoading ? (
            <Skeleton shape="text" className="h-10 w-full" />
          ) : rows.length === 0 ? (
            <EmptyState icon={RiInboxLine} title="No settings stored yet" />
          ) : (
            <ul className="divide-y divide-separator-border rounded-xl border border-border-button-default">
              {rows.map((row) => (
                <li key={row.key} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <span className="text-body-2-medium text-text-primary">{row.key}</span>
                  <span className="min-w-0 flex-1 truncate text-body-2-regular text-text-secondary">{row.value}</span>
                  <span className="text-caption-1-regular text-text-tertiary">{new Date(row.updated_at).toLocaleString()}</span>
                </li>
              ))}
            </ul>
          )}
          {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          <Input label="Setting key" value={key} onChange={setKey} placeholder="e.g. support.email" />
          <Input label="Value" value={value} onChange={setValue} />
          <div>
            <Button variant="primary" size="small" disabled={!key.trim() || save.isPending} onClick={() => save.mutate()}>
              {save.isPending ? "Saving..." : "Save setting"}
            </Button>
          </div>
        </div>
      </SectionCard>
    </div>
  );
}
