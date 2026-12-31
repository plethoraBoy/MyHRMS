"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiCheckLine, RiRefreshLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { api, ApiError } from "@workspace/api-client/client";
import { usePlatformDashboardStats, usePlatformIncidents, usePlatformProvisioningJobs } from "@workspace/api-client/hooks";
import { humanize } from "@workspace/shared/format";

import { AuditSection } from "./sections/audit-section";
import { MigrationsSection } from "./sections/migrations-section";
import { ServiceHealthSection } from "./sections/service-health-section";

function StatCard({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="rounded-2xl border border-separator-border bg-background-secondary-default p-4">
      <p className="truncate text-caption-1-semibold text-text-tertiary">{label}</p>
      <p className="mt-1 text-title-2-semibold tabular-nums text-text-primary">{value}</p>
      {hint && <p className="text-caption-1-regular text-text-tertiary">{hint}</p>}
    </div>
  );
}

function num(stats: Record<string, unknown>, key: string): string {
  const value = stats[key];
  return typeof value === "number" ? value.toLocaleString() : "—";
}

/** A — platform overview from real aggregates; deep surfaces stay on their own pages. */
export function PlatformDashboard() {
  const stats = usePlatformDashboardStats();
  const jobs = usePlatformProvisioningJobs();
  const incidents = usePlatformIncidents();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const [severity, setSeverity] = useState("minor");
  const [service, setService] = useState("");

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["platform", "dashboard-stats"] });
    void queryClient.invalidateQueries({ queryKey: ["platform", "incidents"] });
  };

  const createIncident = useMutation({
    mutationFn: () =>
      api.createPlatformIncident({ title: title.trim(), severity, service: service.trim() || undefined }),
    onSuccess: () => {
      setTitle("");
      setService("");
      toast.success("Incident recorded.");
      invalidate();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Unable to record incident"),
  });

  const setIncidentStatus = useMutation({
    mutationFn: (vars: { id: string; status: string }) => api.updatePlatformIncident(vars.id, vars.status),
    onSuccess: () => {
      toast.success("Incident updated.");
      invalidate();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Unable to update incident"),
  });

  const data = stats.data?.data;
  const failedJobs = (jobs.data?.data ?? []).filter((job) => job.status === "failed");
  const incidentRows = (incidents.data?.data ?? []) as Array<Record<string, string>>;
  const openIncidents = incidentRows.filter((row) => row.status !== "resolved");

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Platform dashboard"
        description="Tenants, subscriptions, infrastructure and open incidents at a glance."
        actions={
          <Button
            variant="secondary"
            size="small"
            leadingIcon={RiRefreshLine}
            disabled={stats.isFetching}
            onClick={() => {
              void stats.refetch();
              void jobs.refetch();
              void incidents.refetch();
            }}
          >
            {stats.isFetching ? "Refreshing…" : "Refresh"}
          </Button>
        }
      />

      {stats.isError ? (
        <ErrorState
          message={stats.error instanceof ApiError ? stats.error.message : "Dashboard metrics are unavailable"}
          retry={
            <Button variant="secondary" size="small" onClick={() => stats.refetch()}>
              Try again
            </Button>
          }
        />
      ) : stats.isLoading || !data ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-24 rounded-2xl" />
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          <SectionCard title="Tenants">
            <div className="grid grid-cols-2 gap-3 p-5 lg:grid-cols-4">
              <StatCard label="Total tenants" value={num(data, "tenants_total")} />
              <StatCard label="Active" value={num(data, "tenants_active")} />
              <StatCard label="Suspended" value={num(data, "tenants_suspended")} />
              <StatCard label="New (30 days)" value={num(data, "tenants_new_30d")} />
              <StatCard label="Trial subscriptions" value={num(data, "subscriptions_trial")} />
              <StatCard label="Provisioning failed" value={num(data, "provisioning_failed")} />
              <StatCard label="Provisioning pending" value={num(data, "provisioning_pending")} />
              <StatCard label="Open support tickets" value={num(data, "support_open")} />
            </div>
          </SectionCard>

          <SectionCard title="Commercial">
            <div className="grid grid-cols-2 gap-3 p-5 lg:grid-cols-4">
              <StatCard label="Active subscriptions" value={num(data, "subscriptions_active")} />
              <StatCard label="Expired subscriptions" value={num(data, "subscriptions_expired")} />
              <StatCard label="Renewals due" value={num(data, "renewals_due_14d")} hint="7 days back, 14 days ahead" />
              <StatCard label="Payments recorded" value={num(data, "invoices_paid_cents")} hint="Minor units, all currencies" />
              <StatCard label="Invoices outstanding" value={num(data, "invoices_outstanding")} />
              <StatCard label="Invoices failed" value={num(data, "invoices_failed")} />
              <StatCard label="Products available" value={num(data, "modules_available")} />
              <StatCard label="Module requests pending" value={num(data, "module_requests_pending")} />
            </div>
          </SectionCard>

          <SectionCard title="Infrastructure">
            <div className="grid grid-cols-2 gap-3 p-5 lg:grid-cols-4">
              <StatCard label="Registered servers" value={num(data, "servers_total")} />
              <StatCard label="Active servers" value={num(data, "servers_healthy")} />
              <StatCard label="Active tenant databases" value={num(data, "tenant_databases")} />
              <StatCard label="Failed migrations" value={num(data, "migrations_failed")} />
            </div>
          </SectionCard>
        </div>
      )}

      <SectionCard
        title="Incidents"
        description="Operational incidents recorded by platform administrators."
        action={
          <Link href="/platform/support" className="text-body-2-medium rounded-sm text-text-accent outline-none hover:underline focus-visible:ring-2 focus-visible:ring-border-focus-ring">
            Support tickets
          </Link>
        }
      >
        <div className="flex flex-col gap-4 p-5">
          <div className="flex flex-wrap items-end gap-3">
            <Input label="Title" value={title} onChange={setTitle} placeholder="e.g. Provisioning queue stuck" className="min-w-56 flex-1" />
            <Select label="Severity" selectedKey={severity} onSelectionChange={(key) => key && setSeverity(String(key))} className="min-w-36">
              <SelectItem id="minor">Minor</SelectItem>
              <SelectItem id="major">Major</SelectItem>
              <SelectItem id="critical">Critical</SelectItem>
            </Select>
            <Input label="Service (optional)" value={service} onChange={setService} placeholder="e.g. organization" className="min-w-40" />
            <Button variant="primary" size="small" disabled={!title.trim() || createIncident.isPending} onClick={() => createIncident.mutate()}>
              Record incident
            </Button>
          </div>
          {incidents.isLoading ? (
            <Skeleton className="h-16 rounded-xl" />
          ) : incidents.isError ? (
            <ErrorState message="Incidents are unavailable" retry={<Button variant="secondary" size="small" onClick={() => incidents.refetch()}>Try again</Button>} />
          ) : openIncidents.length === 0 ? (
            <EmptyState icon={RiCheckLine} title="No open incidents" body="Record one above when something needs follow-up." />
          ) : (
            <ul className="flex flex-col gap-2">
              {openIncidents.map((row) => (
                <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-separator-border px-3 py-2">
                  <span className="flex min-w-0 items-center gap-2">
                    <StatusBadge tone={row.severity === "critical" ? "danger" : row.severity === "major" ? "warning" : "neutral"}>
                      {humanize(row.severity)}
                    </StatusBadge>
                    <span className="truncate text-body-2-medium text-text-primary">{row.title}</span>
                    <span className="text-caption-1-regular text-text-tertiary">{humanize(row.status)}</span>
                  </span>
                  <span className="flex gap-2">
                    {row.status === "open" && (
                      <Button variant="secondary" size="xs" disabled={setIncidentStatus.isPending} onClick={() => setIncidentStatus.mutate({ id: row.id, status: "acknowledged" })}>
                        Acknowledge
                      </Button>
                    )}
                    <Button variant="primary" size="xs" disabled={setIncidentStatus.isPending} onClick={() => setIncidentStatus.mutate({ id: row.id, status: "resolved" })}>
                      Resolve
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {failedJobs.length > 0 && (
            <p role="alert" className="text-body-2-medium text-text-error-primary">
              {failedJobs.length === 1 ? "1 provisioning job failed." : `${failedJobs.length} provisioning jobs failed.`}{" "}
              <Link href="/platform/infrastructure/jobs" className="underline">
                Review and retry
              </Link>
            </p>
          )}
        </div>
      </SectionCard>

      <ServiceHealthSection />
      <MigrationsSection limit={5} />
      <AuditSection limit={5} />
    </div>
  );
}
