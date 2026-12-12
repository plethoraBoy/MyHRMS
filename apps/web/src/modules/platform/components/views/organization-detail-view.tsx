"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Button } from "@workspace/ui/components/base/buttons/button";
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
} from "@workspace/api-client/hooks";

import { toastApiError } from "../../lib/errors";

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
  const health = usePlatformOrganizationHealth(id);
  const row = organization.data?.data;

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
        title={row?.name ?? "Organisation"}
        description={row ? `Workspace ${row.slug}` : "Tenant details"}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="small" onClick={() => history.back()}>
              Back
            </Button>
            {row && (
              <Button
                variant="secondary"
                size="small"
                disabled={migrate.isPending}
                onClick={() => migrate.mutate()}
              >
                {migrate.isPending ? "Migrating..." : "Migrate schema"}
              </Button>
            )}
            {row && (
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
          <Tab id="usage">Usage</Tab>
          <Tab id="audit">Audit history</Tab>
        </TabList>

        <TabPanel id="overview" className="mt-4">
          <div className="flex flex-col gap-6">
            <SectionCard title="Tenant">
              {organization.isLoading ? (
                <div className="p-5"><Skeleton shape="text" className="h-10 w-full" /></div>
              ) : organization.isError || !row ? (
                <ErrorState message="This organisation could not be loaded." />
              ) : (
                <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2">
                  {[
                    { label: "Tenant id", value: row.id },
                    { label: "Name", value: row.name },
                    { label: "Workspace", value: row.slug },
                    { label: "Status", value: row.status },
                    { label: "Database", value: row.db_name ?? "not provisioned" },
                    { label: "Database status", value: row.db_status ?? "-" },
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
              description="Connectivity probe against the tenant's dedicated server."
            >
              <div className="flex flex-wrap items-center gap-3 p-5">
                {health.isLoading ? (
                  <Skeleton shape="text" className="w-40" />
                ) : health.isError || !health.data ? (
                  <StatusBadge tone="danger">unreachable</StatusBadge>
                ) : (
                  <>
                    <StatusBadge tone={health.data.data.healthy ? "success" : "danger"}>
                      {health.data.data.healthy ? "healthy" : "unreachable"}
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

        <TabPanel id="modules" className="mt-4">
          <ModulesMatrix tenantId={id} />
        </TabPanel>

        <TabPanel id="subscription" className="mt-4">
          <SubscriptionPanel tenantId={id} />
        </TabPanel>

        <TabPanel id="usage" className="mt-4">
          <UsagePanel tenantId={id} />
        </TabPanel>

        <TabPanel id="audit" className="mt-4">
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
          <StatusBadge tone="success">{row.lifecycle}</StatusBadge>
        ) : (
          <StatusBadge tone="danger">disabled · {row.lifecycle}</StatusBadge>
        ),
    },
    {
      id: "plan",
      header: "In plan",
      cell: (row) => <StatusBadge tone={row.in_plan ? "info" : "neutral"}>{row.in_plan ? "Included" : "Not included"}</StatusBadge>,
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
          <Button variant="ghost" size="xs" disabled={assign.isPending} onClick={() => setConfirmDisable(row)}>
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
              <p role="alert" className="text-body-2-medium text-text-warning-primary">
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
  const entries = Object.entries(usage.data?.data ?? {});
  return (
    <SectionCard title="Usage" description="Live counts from the tenant's dedicated database.">
      <div className="p-5">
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

function AuditPanel({ tenantId }: { tenantId: string }) {
  const logs = usePlatformAuditLogs();
  const rows = (logs.data?.data ?? []).filter((row) => row.target_id === tenantId);
  return (
    <SectionCard title="Audit history" description="Platform actions recorded against this organization.">
      <div className="p-5 pt-0">
        {logs.isLoading ? (
          <Skeleton shape="text" className="h-10 w-full" />
        ) : rows.length === 0 ? (
          <p className="text-body-2-regular text-text-secondary">No platform audit events for this organization yet.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {rows.map((row) => (
              <li key={row.id} className="flex items-center justify-between rounded-xl border border-border-primary-default p-3">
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
