"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiDatabase2Line } from "@/lib/icons";
import { detailHref } from "@/lib/native-target";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import type { DatabaseServerRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { usePlatformDatabaseServers, usePlatformOrganizations } from "@workspace/api-client/hooks";

export function DatabaseServersSection() {
  const queryClient = useQueryClient();
  const servers = usePlatformDatabaseServers();
  const organizations = usePlatformOrganizations();
  const rows: DatabaseServerRow[] = servers.data?.data ?? [];
  const orgs = (organizations.data?.data ?? []).filter((org) => org.slug !== "platform");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ tenant_id: "", host: "", port: "", provider: "external", region: "" });
  const [error, setError] = useState<string | null>(null);

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ["platform"] });

  const register = useMutation({
    mutationFn: () =>
      api.registerDatabaseServer({
        tenant_id: form.tenant_id,
        host: form.host.trim(),
        port: Number(form.port),
        provider: form.provider.trim() || "external",
        region: form.region.trim() || undefined,
      }),
    onSuccess: () => {
      toast.success("Server registered. Verify connectivity from the organization page.");
      setShowForm(false);
      setForm({ tenant_id: "", host: "", port: "", provider: "external", region: "" });
      setError(null);
      invalidate();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to register server"),
  });

  const testConnection = useMutation({
    mutationFn: (tenantId: string) => api.verifyPlatformTenantDatabase(tenantId),
    onSuccess: (result) =>
      result.data.healthy
        ? toast.success(`${result.data.database} reachable (${result.data.status}).`)
        : toast.error(`${result.data.database} is unreachable.`),
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Connection test failed"),
  });

  const setStatus = useMutation({
    mutationFn: (vars: { tenantId: string; status: string }) => api.setDatabaseServerStatus(vars.tenantId, vars.status),
    onSuccess: () => {
      toast.success("Server status updated.");
      invalidate();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Unable to update server"),
  });

  return (
    <SectionCard
      title="Database servers"
      description="All tenant databases live on the one shared PostgreSQL server (separate logical database per organization). Decommissioned rows are legacy dedicated servers that are no longer in use."
      action={
        <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={() => setShowForm((v) => !v)}>
          Register server
        </Button>
      }
    >
      {showForm && (
        <div className="flex flex-col gap-3 border-b border-separator-border p-5">
          {error && (
            <p role="alert" className="text-body-2-medium text-text-error-primary">
              {error}
            </p>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Select label="Organization" selectedKey={form.tenant_id || null} onSelectionChange={(key) => setForm((s) => ({ ...s, tenant_id: key ? String(key) : "" }))}>
              {orgs.map((org) => (
                <SelectItem key={org.id} id={org.id}>
                  {org.name}
                </SelectItem>
              ))}
            </Select>
            <Input label="Provider" value={form.provider} onChange={(v) => setForm((s) => ({ ...s, provider: v }))} hint="e.g. external, aws_rds, self_hosted" />
            <Input label="Host" value={form.host} onChange={(v) => setForm((s) => ({ ...s, host: v }))} placeholder="db.internal.example" />
            <Input label="Port" inputMode="numeric" value={form.port} onChange={(v) => setForm((s) => ({ ...s, port: v }))} placeholder="5432" />
            <Input label="Region (optional)" value={form.region} onChange={(v) => setForm((s) => ({ ...s, region: v }))} />
          </div>
          <div>
            <Button
              variant="primary"
              size="small"
              disabled={!form.tenant_id || !form.host.trim() || !form.port.trim() || register.isPending}
              onClick={() => register.mutate()}
            >
              {register.isPending ? "Registering…" : "Register server"}
            </Button>
          </div>
        </div>
      )}
      {servers.isLoading ? (
        <div className="p-5">
          <Skeleton shape="text" className="h-10 w-full" />
        </div>
      ) : servers.isError ? (
        <ErrorState
          message="Database servers are unavailable"
          retry={
            <Button variant="secondary" size="small" onClick={() => servers.refetch()}>
              Try again
            </Button>
          }
        />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={RiDatabase2Line}
          title="No database servers registered"
          body="Register one to point a tenant at its PostgreSQL server."
        />
      ) : (
        <ul className="divide-y divide-separator-border">
          {rows.map((server) => (
            <li key={server.tenant_id} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
              <StatusBadge tone={server.status === "active" ? "success" : server.status === "failed" ? "danger" : "warning"}>
                <span className="capitalize">{server.status}</span>
              </StatusBadge>
              <div className="min-w-0 flex-1">
                <Link href={detailHref("/platform/organizations", server.tenant_id)} className="block truncate text-body-2-medium text-text-primary hover:underline">
                  {server.organisation}
                </Link>
                <p className="text-caption-1-regular text-text-tertiary">
                  {server.provider} · {server.host}:{server.port}
                </p>
              </div>
              <Button
                variant="ghost"
                size="xs"
                disabled={testConnection.isPending}
                onClick={() => testConnection.mutate(server.tenant_id)}
              >
                Test connection
              </Button>
              {server.status === "active" ? (
                <Button
                  variant="danger"
                  size="xs"
                  disabled={setStatus.isPending}
                  onClick={() => {
                    if (window.confirm(`Suspend database server for tenant ${server.tenant_id}?`)) {
                      setStatus.mutate({ tenantId: server.tenant_id, status: "suspended" });
                    }
                  }}
                >
                  Suspend
                </Button>
              ) : (
                <Button variant="ghost" size="xs" disabled={setStatus.isPending} onClick={() => setStatus.mutate({ tenantId: server.tenant_id, status: "active" })}>
                  Activate
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
