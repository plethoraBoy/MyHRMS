"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Switch } from "@workspace/ui/components/base/switch/switch";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@workspace/ui/components/base/modal/modal";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { formatDateTime } from "@workspace/shared/format";
import { api } from "@workspace/api-client/client";
import {
  usePlatformAuditLogs,
  usePlatformOrganization,
  usePlatformOrganizationHealth,
  usePlatformSubscriptions,
  useSupportTickets,
} from "@workspace/api-client/hooks";

import { toastApiError } from "../../lib/errors";
import { PLATFORM_TENANT_SLUG } from "@/lib/navigation/items";
import { ConfirmDialog } from "@/components/confirm-dialog";

type MatrixRow = {
  code: string;
  name: string;
  lifecycle: string;
  global_enabled: boolean;
  in_plan: boolean;
  assignment: boolean | null;
  effective: boolean;
  dependencies: string[];
};

const FALLBACK_PLANS = ["trial", "standard", "professional", "enterprise", "custom"];

export function OrganizationDetailView({ id }: { id: string }) {
  const queryClient = useQueryClient();
  const organization = usePlatformOrganization(id);
  const row = organization.data?.data;
  // The platform tenant lives in the master DB: no dedicated server to probe,
  // migrate or suspend.
  const isPlatform = row?.slug === PLATFORM_TENANT_SLUG;
  const health = usePlatformOrganizationHealth(isPlatform ? null : id);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["platform"] });
  const status = useMutation({
    mutationFn: (next: "active" | "suspended") => api.setPlatformOrganizationStatus(id, next),
    onSuccess: refresh,
    onError: (err) => toastApiError(err, "Unable to change status"),
  });
  const migrate = useMutation({
    mutationFn: () => api.migratePlatformTenant(id),
    onSuccess: refresh,
    onError: (err) => toastApiError(err, "Migration failed"),
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={row?.name ?? "Organization"}
        description={row ? `Workspace ${row.slug}` : "Tenant details"}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="small" onClick={() => history.back()}>
              Back
            </Button>
            {row && !isPlatform && (
              <Button
                variant="secondary"
                size="small"
                disabled={migrate.isPending}
                onClick={() => migrate.mutate()}
              >
                {migrate.isPending ? "Migrating..." : "Migrate schema"}
              </Button>
            )}
            {row && !isPlatform && (
              <Button
                variant={row.status === "active" ? "danger" : "primary"}
                size="small"
                disabled={status.isPending}
                onClick={() => status.mutate(row.status === "active" ? "suspended" : "active")}
              >
                {row.status === "active" ? "Suspend" : "Activate"}
              </Button>
            )}
          </div>
        }
      />

      <Tabs aria-label="Organization sections">
        <TabList>
          <Tab id="overview">Overview</Tab>
          <Tab id="modules">Modules</Tab>
          <Tab id="subscription">Subscription</Tab>
          <Tab id="usage">Usage and limits</Tab>
          {!isPlatform && <Tab id="backup">Backup and server</Tab>}
          <Tab id="admins">Administrators</Tab>
          <Tab id="config">Configuration</Tab>
          <Tab id="provisioning">Provisioning history</Tab>
          <Tab id="support">Support history</Tab>
          <Tab id="audit">Audit history</Tab>
        </TabList>

        <TabPanel id="overview">
          <div className="flex flex-col gap-6">
            <SectionCard title="Tenant">
              {organization.isLoading ? (
                <div className="p-5"><Skeleton shape="text" className="h-10 w-full" /></div>
              ) : organization.isError || !row ? (
                <ErrorState message="This organisation could not be loaded." />
              ) : (
                <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2">
                  {[
                    { label: "Tenant ID", value: row.id },
                    { label: "Name", value: row.name },
                    { label: "Workspace", value: row.slug },
                    { label: "Status", value: row.status },
                    {
                      label: "Database",
                      value: isPlatform ? "Master database (control plane)" : (row.db_name ?? "not provisioned"),
                    },
                    { label: "Database status", value: isPlatform ? "active" : (row.db_status ?? "-") },
                    { label: "Last error", value: row.last_error ?? "-" },
                    { label: "Created", value: new Date(row.created_at).toLocaleString() },
                  ].map((item) => (
                    <div key={item.label} className="flex flex-col gap-1">
                      <p className="text-caption-1-regular text-text-tertiary">{item.label}</p>
                      <p className="truncate text-body-2-medium text-text-primary" dir="auto">{item.value}</p>
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>

            <SectionCard
              title="Database health"
              description={
                isPlatform
                  ? "The platform workspace runs on the master control-plane database. There is no dedicated server to probe."
                  : "Connectivity probe against the tenant's dedicated server."
              }
            >
              <div className="flex flex-wrap items-center gap-3 p-5">
                {isPlatform ? (
                  <StatusBadge tone="success">Healthy (master database)</StatusBadge>
                ) : health.isLoading ? (
                  <Skeleton shape="text" className="w-40" />
                ) : health.isError || !health.data ? (
                  <StatusBadge tone="danger">Unreachable</StatusBadge>
                ) : (
                  <>
                    <StatusBadge tone={health.data.data.healthy ? "success" : "danger"}>
                      {health.data.data.healthy ? "Healthy" : "Unreachable"}
                    </StatusBadge>
                    <span className="text-body-2-regular text-text-secondary">
                      {health.data.data.database} ({health.data.data.status})
                    </span>
                  </>
                )}
              </div>
            </SectionCard>
          </div>
        </TabPanel>

        <TabPanel id="modules">
          <div className="flex flex-col gap-6">
            <ModulesMatrix tenantId={id} />
            <FeatureToggles tenantId={id} />
          </div>
        </TabPanel>

        <TabPanel id="subscription">
          <SubscriptionPanel tenantId={id} />
        </TabPanel>

        <TabPanel id="usage">
          <UsagePanel tenantId={id} />
        </TabPanel>

        {!isPlatform && (
          <TabPanel id="backup">
            <BackupPanel tenantId={id} />
          </TabPanel>
        )}

        <TabPanel id="admins">
          <AdministratorsPanel tenantId={id} />
        </TabPanel>

        <TabPanel id="config">
          <ConfigurationPanel tenantId={id} />
        </TabPanel>

        <TabPanel id="provisioning">
          <ProvisioningHistoryPanel tenantId={id} />
        </TabPanel>

        <TabPanel id="support">
          <SupportHistoryPanel tenantId={id} />
        </TabPanel>

        <TabPanel id="audit">
          <AuditPanel tenantId={id} />
        </TabPanel>
      </Tabs>
    </div>
  );
}

function ModulesMatrix({ tenantId }: { tenantId: string }) {
  const queryClient = useQueryClient();
  const matrix = useQuery({
    queryKey: ["platform", "module-matrix", tenantId],
    queryFn: () => api.organizationModuleMatrix(tenantId),
  });
  const [confirmDisable, setConfirmDisable] = useState<MatrixRow | null>(null);
  const rows = (matrix.data?.data.modules ?? []) as unknown as MatrixRow[];
  const plan = matrix.data?.data.plan ?? null;

  const assign = useMutation({
    mutationFn: (input: { code: string; enabled: boolean }) =>
      api.setPlatformModuleAssignment(tenantId, input.code, input.enabled),
    onSuccess: (_res, input) => {
      toast.success(`Module ${input.code} ${input.enabled ? "enabled" : "disabled"} for this tenant.`);
      void queryClient.invalidateQueries({ queryKey: ["platform", "module-matrix", tenantId] });
      void queryClient.invalidateQueries({ queryKey: ["platform", "module-assignments"] });
      setConfirmDisable(null);
    },
    onError: (err) => toastApiError(err, "Assignment failed"),
  });

  const dependentsOf = (code: string) =>
    rows.filter((r) => r.effective && r.dependencies.includes(code)).map((r) => r.name);

  const columns: DataTableColumn<MatrixRow>[] = [
    { id: "name", header: "Module", isRowHeader: true, cell: (row) => `${row.name} (${row.code})` },
    {
      id: "global",
      header: "Global",
      cell: (row) =>
        row.global_enabled &&
        ["published", "active", "deployed"].includes(row.lifecycle) ? (
          <StatusBadge tone="success">
            <span className="capitalize">{row.lifecycle}</span>
          </StatusBadge>
        ) : (
          <StatusBadge tone="danger">
            Disabled · <span className="capitalize">{row.lifecycle}</span>
          </StatusBadge>
        ),
    },
    {
      id: "plan",
      header: "In plan",
      cell: (row) => <StatusBadge tone={row.in_plan ? "success" : "neutral"}>{row.in_plan ? "Included" : "Not included"}</StatusBadge>,
    },
    {
      id: "effective",
      header: "Effective",
      cell: (row) =>
        row.effective ? (
          <StatusBadge tone="success">Enabled</StatusBadge>
        ) : (
          <StatusBadge tone="warning">Not effective</StatusBadge>
        ),
    },
    {
      id: "actions",
      header: "",
      cell: (row) =>
        row.assignment === true || (row.assignment === null && row.in_plan) ? (
          <Button variant="danger" size="xs" disabled={assign.isPending} onClick={() => setConfirmDisable(row)}>
            Disable
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="xs"
            disabled={assign.isPending}
            onClick={() => assign.mutate({ code: row.code, enabled: true })}
          >
            Enable
          </Button>
        ),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <p className="text-body-2-regular text-text-secondary">
        Current plan: <strong>{plan ?? "none (no active subscription)"}</strong>. Global disablement always wins
        over a tenant assignment; disabling a module never deletes tenant business data.
      </p>
      <DataTable
        aria-label="Module matrix"
        columns={columns}
        rows={rows}
        rowId={(row) => row.code}
        isLoading={matrix.isLoading}
        error={
          matrix.isError ? (
            <ErrorState
              message="Module matrix could not be loaded."
              retry={
                <Button variant="secondary" size="small" onClick={() => void matrix.refetch()}>
                  Try again
                </Button>
              }
            />
          ) : undefined
        }
      />

      {confirmDisable && (
        <Modal size="md" aria-label="Confirm module disable" isOpen onOpenChange={(open) => !open && setConfirmDisable(null)}>
          <ModalHeader
            title={`Disable ${confirmDisable.name} for this tenant?`}
            description="Existing tenant data is preserved; access stops immediately."
          />
          <ModalBody className="flex flex-col gap-3 py-2">
            {dependentsOf(confirmDisable.code).length > 0 && (
              <p role="alert" className="text-body-2-medium text-status-yellow-text">
                Enabled modules depending on it: {dependentsOf(confirmDisable.code).join(", ")}. They will also
                become ineffective until this module is re-enabled.
              </p>
            )}
            <p className="text-body-2-regular text-text-secondary">
              The tenant keeps its records and can be re-enabled at any time.
            </p>
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" size="small" onClick={() => setConfirmDisable(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              size="small"
              disabled={assign.isPending}
              onClick={() => assign.mutate({ code: confirmDisable.code, enabled: false })}
            >
              {assign.isPending ? "Disabling…" : "Disable module"}
            </Button>
          </ModalFooter>
        </Modal>
      )}
    </div>
  );
}

function SubscriptionPanel({ tenantId }: { tenantId: string }) {
  const queryClient = useQueryClient();
  const subscriptions = usePlatformSubscriptions();
  const plans = useQuery({ queryKey: ["platform", "plans"], queryFn: () => api.studioPlans() });
  const current = (subscriptions.data?.data ?? []).find((s) => s.tenant_id === tenantId);
  const planCodes = Array.from(
    new Set([
      ...(plans.data?.data ?? []).map((p) => String((p as { code?: string }).code ?? "")).filter(Boolean),
      ...FALLBACK_PLANS,
    ]),
  );

  const [plan, setPlan] = useState("");
  const [status, setStatus] = useState("active");

  const save = useMutation({
    mutationFn: () => api.setPlatformSubscription(tenantId, { plan, status }),
    onSuccess: () => {
      toast.success("Subscription updated. Entitlements re-evaluate immediately.");
      void queryClient.invalidateQueries({ queryKey: ["platform", "subscriptions"] });
      void queryClient.invalidateQueries({ queryKey: ["platform", "module-matrix", tenantId] });
    },
    onError: (err) => toastApiError(err, "Unable to update subscription"),
  });

  return (
    <SectionCard title="Subscription" description="Plan changes take effect on the next request; explicit tenant module assignments are preserved.">
      <div className="flex flex-col gap-4 p-5">
        <p className="text-body-2-regular text-text-secondary">
          Current: <strong>{current ? `${current.plan} (${current.status})` : "no subscription row"}</strong>
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <Select label="Plan" selectedKey={plan || current?.plan || "standard"} onSelectionChange={(key) => setPlan(String(key))} className="w-52">
            {planCodes.map((code) => (
              <SelectItem key={code} id={code}>{code}</SelectItem>
            ))}
          </Select>
          <Select label="Status" selectedKey={status} onSelectionChange={(key) => setStatus(String(key))} className="w-44">
            <SelectItem id="active">active</SelectItem>
            <SelectItem id="suspended">suspended</SelectItem>
            <SelectItem id="cancelled">cancelled</SelectItem>
          </Select>
          <Button
            variant="primary"
            size="small"
            disabled={save.isPending}
            onClick={() => save.mutate()}
          >
            {save.isPending ? "Saving…" : "Save subscription"}
          </Button>
        </div>
      </div>
    </SectionCard>
  );
}

function UsagePanel({ tenantId }: { tenantId: string }) {
  const usage = useQuery({
    queryKey: ["platform", "usage", tenantId],
    queryFn: () => api.platformOrganizationUsage(tenantId),
  });
  const subscriptions = usePlatformSubscriptions();
  const limits = (subscriptions.data?.data ?? []).find((s) => s.tenant_id === tenantId)?.limits;
  const entries = Object.entries(usage.data?.data ?? {});
  return (
    <SectionCard title="Usage and limits" description="Live counts from the tenant's dedicated database, plus plan limits.">
      <div className="flex flex-col gap-5 p-5">
        {limits && Object.keys(limits).length > 0 && (
          <div>
            <p className="mb-2 text-body-2-semibold text-text-primary">Plan limits</p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {Object.entries(limits).map(([key, value]) => (
                <div key={key} className="flex flex-col gap-1">
                  <p className="text-caption-1-regular text-text-tertiary">{key.replaceAll("_", " ")}</p>
                  <p className="text-body-2-medium text-text-primary">{JSON.stringify(value)}</p>
                </div>
              ))}
            </div>
          </div>
        )}
        {usage.isLoading ? (
          <Skeleton shape="text" className="h-10 w-full" />
        ) : usage.isError || !usage.data ? (
          <ErrorState
            message="Usage could not be loaded."
            retry={
              <Button variant="secondary" size="small" onClick={() => void usage.refetch()}>
                Try again
              </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {entries.map(([key, value]) => (
              <div key={key} className="flex flex-col gap-1">
                <p className="text-caption-1-regular text-text-tertiary">{key.replaceAll("_", " ")}</p>
                <p className="text-body-2-medium text-text-primary">{JSON.stringify(value)}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </SectionCard>
  );
}

function BackupPanel({ tenantId }: { tenantId: string }) {
  const queryClient = useQueryClient();
  const backups = useQuery({
    queryKey: ["platform", "backups", tenantId],
    queryFn: () => api.listPlatformTenantBackups(tenantId),
  });
  const events = useQuery({
    queryKey: ["platform", "events", tenantId],
    queryFn: () => api.platformOrganizationEvents(tenantId),
  });
  const [confirmRestore, setConfirmRestore] = useState<string | null>(null);
  const [confirmSuspend, setConfirmSuspend] = useState(false);
  const [confirmPurge, setConfirmPurge] = useState(false);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["platform", "backups", tenantId] });
    void queryClient.invalidateQueries({ queryKey: ["platform"] });
  };
  const backup = useMutation({
    mutationFn: () => api.backupPlatformTenant(tenantId),
    onSuccess: () => {
      toast.success("Backup created.");
      invalidate();
    },
    onError: (err) => toastApiError(err, "Backup failed"),
  });
  const restore = useMutation({
    mutationFn: (file: string) => api.restorePlatformTenant(tenantId, file),
    onSuccess: () => toast.success("Backup restored."),
    onError: (err) => toastApiError(err, "Restore failed"),
  });
  const server = useMutation({
    mutationFn: (purge: boolean) => api.decommissionPlatformOrganization(tenantId, purge),
    onSuccess: (_d, purge) => {
      toast.success(purge ? "Server decommissioned." : "Server suspended.");
      invalidate();
    },
    onError: (err) => toastApiError(err, "Server action failed"),
  });

  const files = backups.data?.data ?? [];
  const eventRows = events.data?.data ?? [];

  return (
    <div className="flex flex-col gap-6">
      <SectionCard
        title="Backups"
        description="Local pg_dump archives for this tenant database. The newest are kept; older ones are pruned by retention."
        action={
          <Button variant="primary" size="small" disabled={backup.isPending} onClick={() => backup.mutate()}>
            {backup.isPending ? "Backing up…" : "Backup now"}
          </Button>
        }
      >
        <div className="p-5">
          {backups.isLoading ? (
            <Skeleton className="h-20 rounded-xl" />
          ) : backups.isError ? (
            <ErrorState message="Backups could not be loaded." retry={<Button variant="secondary" size="small" onClick={() => backups.refetch()}>Try again</Button>} />
          ) : files.length === 0 ? (
            <p className="text-body-2-regular text-text-secondary">No backups yet. Take one before risky schema work.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {files.map((file) => (
                <li key={file.file} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-separator-border px-3 py-2">
                  <span className="truncate text-body-2-medium text-text-primary">{file.file}</span>
                  <span className="flex items-center gap-2">
                    <span className="text-caption-1-regular text-text-tertiary">{Math.round(file.size / 1024)} KB</span>
                    <Button variant="secondary" size="xs" disabled={restore.isPending} onClick={() => setConfirmRestore(file.file)}>
                      Restore
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SectionCard>

      <SectionCard title="Infrastructure events" description="Provisioning, suspension and lifecycle events for this tenant.">
        <div className="p-5">
          {eventRows.length === 0 ? (
            <p className="text-body-2-regular text-text-secondary">No events recorded.</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {eventRows.map((event) => (
                <li key={event.id} className="flex justify-between gap-2 text-body-2-regular">
                  <span className="text-text-primary">{event.event}</span>
                  <span className="text-text-tertiary">{formatDateTime(event.created_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SectionCard>

      <SectionCard title="Server lifecycle" description="Suspend stops the tenant container and keeps data. Decommission with purge destroys the database volume. This is final.">
        <div className="flex flex-wrap gap-2 p-5">
          <Button variant="danger" size="small" disabled={server.isPending} onClick={() => setConfirmSuspend(true)}>
            Suspend server
          </Button>
          <Button variant="danger" size="small" disabled={server.isPending} onClick={() => setConfirmPurge(true)}>
            Decommission (purge)
          </Button>
        </div>
      </SectionCard>

      <ConfirmDialog
        open={confirmRestore !== null}
        title="Restore backup?"
        description={`Current data will be replaced by "${confirmRestore ?? ""}".`}
        confirmLabel="Restore backup"
        onCancel={() => setConfirmRestore(null)}
        onConfirm={() => {
          if (confirmRestore) restore.mutate(confirmRestore);
          setConfirmRestore(null);
        }}
      />
      <ConfirmDialog
        open={confirmSuspend}
        title="Suspend this server?"
        description="The container stops. Data is kept and can be re-provisioned."
        confirmLabel="Suspend server"
        onCancel={() => setConfirmSuspend(false)}
        onConfirm={() => {
          server.mutate(false);
          setConfirmSuspend(false);
        }}
      />
      <ConfirmDialog
        open={confirmPurge}
        title="Decommission and purge?"
        description="The tenant database and its volume are destroyed. This cannot be undone, so take a backup first."
        confirmLabel="Purge server"
        onCancel={() => setConfirmPurge(false)}
        onConfirm={() => {
          server.mutate(true);
          setConfirmPurge(false);
        }}
      />
    </div>
  );
}

function FeatureToggles({ tenantId }: { tenantId: string }) {
  const queryClient = useQueryClient();
  const features = useQuery({ queryKey: ["platform", "features"], queryFn: () => api.studioFeatures() });
  const overrides = useQuery({
    queryKey: ["platform", "tenant-features", tenantId],
    queryFn: () => api.studioTenantFeatures(tenantId),
  });
  const overrideMap = new Map(
    (overrides.data?.data ?? []).map((row) => [String(row.feature_code), row.enabled === true]),
  );
  const setFeature = useMutation({
    mutationFn: (vars: { code: string; enabled: boolean }) =>
      api.studioSetTenantFeature(tenantId, vars.code, vars.enabled),
    onSuccess: () => {
      toast.success("Feature flag updated for this tenant.");
      void queryClient.invalidateQueries({ queryKey: ["platform", "tenant-features", tenantId] });
    },
    onError: (err) => toastApiError(err, "Unable to update feature flag"),
  });

  const rows = features.data?.data ?? [];

  return (
    <SectionCard title="Feature flags" description="Per-tenant overrides. Features without an override follow their global status.">
      <div className="flex flex-col gap-2 p-5">
        {features.isLoading || overrides.isLoading ? (
          <Skeleton className="h-20 rounded-xl" />
        ) : features.isError ? (
          <ErrorState message="Feature flags could not be loaded." retry={<Button variant="secondary" size="small" onClick={() => features.refetch()}>Try again</Button>} />
        ) : rows.length === 0 ? (
          <p className="text-body-2-regular text-text-secondary">No features defined yet. Create them in Product and modules, under Studio, Features.</p>
        ) : (
          rows.map((feature) => {
            const code = String(feature.code ?? "");
            const globalActive = feature.status === "active";
            const overridden = overrideMap.has(code);
            const effective = overridden ? (overrideMap.get(code) as boolean) : globalActive;
            return (
              <div key={code} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-separator-border px-3 py-2">
                <span className="min-w-0">
                  <span className="block truncate text-body-2-medium text-text-primary">{String(feature.name ?? code)}</span>
                  <span className="block text-caption-1-regular text-text-tertiary">
                    {code} · global {globalActive ? "active" : "inactive"}
                    {overridden ? " · tenant override" : ""}
                  </span>
                </span>
                <Switch
                  size="sm"
                  aria-label={`${String(feature.name ?? code)} for this tenant`}
                  isSelected={effective}
                  isDisabled={setFeature.isPending}
                  onChange={(value) => setFeature.mutate({ code, enabled: value })}
                />
              </div>
            );
          })
        )}
      </div>
    </SectionCard>
  );
}

function AdministratorsPanel({ tenantId }: { tenantId: string }) {
  const organization = usePlatformOrganization(tenantId);
  const slug = organization.data?.data.slug;
  const admins = useQuery({
    queryKey: ["platform", "tenant-admins"],
    queryFn: () => api.platformTenantAdmins(),
    enabled: Boolean(slug),
  });
  const rows = (admins.data?.data.admins ?? []).filter((a) => a.tenant_slug === slug);
  return (
    <SectionCard title="Administrators" description="Tenant admin accounts in this tenant's database. Manage them from the tenant's Users page (Tenant preview).">
      <div className="flex flex-col gap-2 p-5">
        {admins.isLoading ? (
          <Skeleton className="h-20 rounded-xl" />
        ) : admins.isError ? (
          <ErrorState message="Administrators could not be loaded." retry={<Button variant="secondary" size="small" onClick={() => admins.refetch()}>Try again</Button>} />
        ) : rows.length === 0 ? (
          <p className="text-body-2-regular text-text-secondary">No administrator accounts found for this tenant.</p>
        ) : (
          rows.map((admin) => (
            <div key={admin.email} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-separator-border px-3 py-2">
              <span className="min-w-0">
                <span className="block truncate text-body-2-medium text-text-primary">{admin.full_name}</span>
                <span className="block truncate text-caption-1-regular text-text-tertiary">
                  {admin.email} · MFA {admin.mfa_enabled ? "on" : "off"} · {admin.roles.join(", ")}
                </span>
              </span>
              <StatusBadge tone={admin.status === "active" ? "success" : "warning"}>
                <span className="capitalize">{admin.status}</span>
              </StatusBadge>
            </div>
          ))
        )}
      </div>
    </SectionCard>
  );
}

function ConfigurationPanel({ tenantId }: { tenantId: string }) {
  const queryClient = useQueryClient();
  const organization = usePlatformOrganization(tenantId);
  const row = organization.data?.data;
  const [form, setForm] = useState<Record<string, string> | null>(null);
  const save = useMutation({
    mutationFn: () =>
      api.updatePlatformOrganization(tenantId, {
        name: form?.name || undefined,
        billing_contact_email: form?.billing_contact_email || undefined,
        region: form?.region || undefined,
        timezone: form?.timezone || undefined,
        locale: form?.locale || undefined,
        currency: form?.currency || undefined,
      }),
    onSuccess: () => {
      toast.success("Tenant configuration saved.");
      void queryClient.invalidateQueries({ queryKey: ["platform", "organizations", tenantId] });
      void queryClient.invalidateQueries({ queryKey: ["platform", "organizations"] });
    },
    onError: (err) => toastApiError(err, "Unable to save configuration"),
  });

  useEffect(() => {
    if (row && form === null) {
      setForm({
        name: row.name,
        billing_contact_email: row.billing_contact_email ?? "",
        region: row.region ?? "",
        timezone: row.timezone ?? "UTC",
        locale: row.locale ?? "en-US",
        currency: row.currency ?? "INR",
      });
    }
  }, [row, form]);

  if (organization.isLoading || !row || form === null) {
    return <Skeleton className="h-40 rounded-3xl" />;
  }

  const field = (key: string) => (value: string) => setForm((s) => (s ? { ...s, [key]: value } : s));

  return (
    <SectionCard title="Configuration" description="Organization profile and regional defaults for this tenant.">
      <div className="flex flex-col gap-4 p-5">
        <Input label="Organization name" value={form.name} onChange={field("name")} />
        <Input label="Billing contact email" type="email" value={form.billing_contact_email} onChange={field("billing_contact_email")} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input label="Region" value={form.region} onChange={field("region")} placeholder="e.g. ap-south-1" />
          <Input label="Timezone" value={form.timezone} onChange={field("timezone")} placeholder="Asia/Kolkata" />
          <Input label="Locale" value={form.locale} onChange={field("locale")} placeholder="en-US" />
          <Input label="Currency" value={form.currency} onChange={field("currency")} hint="3-letter code" />
        </div>
        <div>
          <Button variant="primary" size="small" disabled={save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? "Saving…" : "Save configuration"}
          </Button>
        </div>
      </div>
    </SectionCard>
  );
}

function ProvisioningHistoryPanel({ tenantId }: { tenantId: string }) {
  const jobs = useQuery({
    queryKey: ["platform", "provisioning-jobs", tenantId],
    queryFn: () => api.platformProvisioningJobs({ tenant_id: tenantId }),
  });
  const rows = jobs.data?.data ?? [];
  return (
    <SectionCard title="Provisioning history" description="Database provisioning attempts for this tenant.">
      <div className="flex flex-col gap-2 p-5">
        {jobs.isLoading ? (
          <Skeleton className="h-20 rounded-xl" />
        ) : jobs.isError ? (
          <ErrorState message="Provisioning history could not be loaded." retry={<Button variant="secondary" size="small" onClick={() => jobs.refetch()}>Try again</Button>} />
        ) : rows.length === 0 ? (
          <p className="text-body-2-regular text-text-secondary">No provisioning runs yet.</p>
        ) : (
          rows.map((job) => (
            <div key={job.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-separator-border px-3 py-2">
              <span className="text-body-2-medium text-text-primary">{job.step} · attempt {job.attempts}</span>
              <span className="flex items-center gap-2">
                {job.error && <span className="max-w-64 truncate text-caption-1-regular text-text-error-primary">{job.error}</span>}
                <StatusBadge tone={job.status === "succeeded" ? "success" : job.status === "failed" ? "danger" : "warning"}>
                  <span className="capitalize">{job.status}</span>
                </StatusBadge>
              </span>
            </div>
          ))
        )}
      </div>
    </SectionCard>
  );
}

function SupportHistoryPanel({ tenantId }: { tenantId: string }) {
  const tickets = useSupportTickets();
  const organization = usePlatformOrganization(tenantId);
  const rows = (tickets.data?.data ?? []).filter(
    (t) => t.tenant_id === tenantId || (organization.data?.data && t.organisation === organization.data.data.name),
  );
  return (
    <SectionCard title="Support history" description="Support tickets associated with this tenant.">
      <div className="flex flex-col gap-2 p-5">
        {tickets.isLoading ? (
          <Skeleton className="h-20 rounded-xl" />
        ) : tickets.isError ? (
          <ErrorState message="Support history could not be loaded." retry={<Button variant="secondary" size="small" onClick={() => tickets.refetch()}>Try again</Button>} />
        ) : rows.length === 0 ? (
          <p className="text-body-2-regular text-text-secondary">No support tickets for this tenant yet.</p>
        ) : (
          rows.map((ticket) => (
            <div key={ticket.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-separator-border px-3 py-2">
              <span className="min-w-0">
                <span className="block truncate text-body-2-medium text-text-primary">{ticket.title}</span>
                <span className="block text-caption-1-regular text-text-tertiary">
                  {ticket.category} · {ticket.priority}{ticket.assignee ? ` · ${ticket.assignee}` : " · unassigned"}
                </span>
              </span>
              <StatusBadge tone={ticket.status === "resolved" || ticket.status === "closed" ? "success" : "warning"}>
                <span className="capitalize">{ticket.status}</span>
              </StatusBadge>
            </div>
          ))
        )}
      </div>
    </SectionCard>
  );
}

function AuditPanel({ tenantId }: { tenantId: string }) {
  const logs = usePlatformAuditLogs();
  const rows = (logs.data?.data ?? []).filter((row) => row.target_id === tenantId);
  return (
    <SectionCard title="Audit history" description="Platform actions recorded against this organization.">
      <div className="p-5">
        {logs.isLoading ? (
          <Skeleton shape="text" className="h-10 w-full" />
        ) : logs.isError ? (
          <ErrorState
            message="Audit history could not be loaded."
            retry={
              <Button variant="secondary" size="small" onClick={() => logs.refetch()}>
                Try again
              </Button>
            }
          />
        ) : rows.length === 0 ? (
          <p className="text-body-2-regular text-text-secondary">No platform audit events for this organization yet.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {rows.map((row) => (
              <li key={row.id} className="flex items-center justify-between rounded-xl border border-border-button-default p-3">
                <span className="text-body-2-regular text-text-primary">{row.action}</span>
                <span className="text-caption-1-regular text-text-tertiary">{formatDateTime(row.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </SectionCard>
  );
}
