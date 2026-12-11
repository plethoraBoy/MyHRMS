"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiBuilding2Line } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import type { ProductModuleRow, TenantModuleAssignmentRow } from "@workspace/shared/types";
import { api } from "@workspace/api-client/client";
import { usePlatformModuleAssignments, usePlatformModules } from "@workspace/api-client/hooks";

import { toastApiError } from "../../lib/errors";

export function ModulesSection() {
  const queryClient = useQueryClient();
  const modules = usePlatformModules();
  const assignments = usePlatformModuleAssignments();
  const moduleRows: ProductModuleRow[] = modules.data?.data ?? [];
  const assignmentRows: TenantModuleAssignmentRow[] = assignments.data?.data ?? [];
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["platform"] });
  const fail = (err: unknown) => toastApiError(err, "Module request failed");

  const moduleMutation = useMutation({
    mutationFn: ({ code, enabled }: { code: string; enabled: boolean }) =>
      api.setPlatformModuleEnabled(code, enabled),
    onSuccess: () => {
      toast.success("Module availability updated successfully.");
      refresh();
    },
    onError: fail,
  });
  const assignmentMutation = useMutation({
    mutationFn: ({ tenantId, code, enabled }: { tenantId: string; code: string; enabled: boolean }) =>
      api.setPlatformModuleAssignment(tenantId, code, enabled),
    onSuccess: () => {
      toast.success("Tenant module assignment updated successfully.");
      refresh();
    },
    onError: fail,
  });

  return (
    <>
      <SectionCard title="Registry">
        {modules.isLoading ? (
          <div className="p-5">
            <Skeleton shape="text" className="h-10 w-full" />
          </div>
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
      </SectionCard>
      <SectionCard title="Tenant assignments">
        {assignmentRows.length === 0 ? (
          <EmptyState icon={RiBuilding2Line} title="No tenant assignments yet" />
        ) : (
          <ul className="divide-y divide-separator-border">
            {assignmentRows.map((assignment) => (
              <li
                key={`${assignment.tenant_id}-${assignment.module_code}`}
                className="flex flex-wrap items-center gap-3 px-5 py-2.5"
              >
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
      </SectionCard>
    </>
  );
}
