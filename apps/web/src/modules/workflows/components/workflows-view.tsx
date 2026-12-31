"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiDeleteBinLine, RiFlowChart } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader, DrawerTrigger } from "@workspace/ui/components/base/drawer/drawer";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { formatDateTime } from "@workspace/shared/format";
import type { WorkflowInstanceRow, WorkflowRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { useWorkflowInstances, useWorkflows } from "@workspace/api-client/hooks";

import { useAuth } from "@/stores/auth-store";

interface StepDraft {
  /** Stable list identity: removing a step must not shift the others' state. */
  id: string;
  label: string;
  permission: string;
}

/** Common approval permission codes offered in the step editor. */
const PERMISSION_SUGGESTIONS = [
  "leave.approve",
  "expense.approve",
  "payroll.approve",
  "documents.manage",
  "asset.manage",
  "workforce.manage",
  "posh.manage",
  "engagement.manage",
  "benefits.manage",
  "ai.use",
];

export function WorkflowsView() {
  const user = useAuth((state) => state.user);
  const permissions = user?.permissions ?? [];
  const canManage = permissions.includes(PERMISSIONS.documentsManage) || permissions.includes("*");
  const queryClient = useQueryClient();

  const workflows = useWorkflows();
  const instances = useWorkflowInstances();
  const workflowName = useMemo(
    () => new Map((workflows.data?.data ?? []).map((w) => [w.id, w.name])),
    [workflows.data],
  );
  const stepLabel = (row: WorkflowInstanceRow): string => {
    const workflow = workflows.data?.data.find((w) => w.id === row.workflow_id);
    const step = workflow?.steps[row.current_step];
    return step?.label ?? step?.permission ?? "—";
  };

  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [stepDrafts, setStepDrafts] = useState<StepDraft[]>([
    { id: crypto.randomUUID(), label: "Manager approval", permission: "leave.approve" },
    { id: crypto.randomUUID(), label: "HR confirmation", permission: "documents.manage" },
  ]);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["workflows"] });
  const fail = (err: unknown, fallback: string) => setError(err instanceof ApiError ? err.message : fallback);

  const updateStep = (index: number, patch: Partial<StepDraft>) =>
    setStepDrafts((prev) => prev.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  const stepsValid =
    stepDrafts.length > 0 && stepDrafts.every((s) => s.label.trim() && s.permission.trim());

  const create = useMutation({
    mutationFn: () =>
      api.createWorkflow({
        name,
        steps: stepDrafts.map((s, i) => ({
          key: `step_${i + 1}`,
          label: s.label.trim(),
          permission: s.permission.trim(),
        })),
      }),
    onSuccess: () => { setName(""); setError(null); setCreateOpen(false); toast.success("Workflow created."); refresh(); },
    onError: (err) => fail(err, "Unable to create workflow"),
  });

  const [historyFor, setHistoryFor] = useState<string | null>(null);
  const history = useQuery({
    queryKey: ["workflows", "history", historyFor],
    queryFn: () => api.workflowHistory(historyFor as string),
    enabled: historyFor !== null,
  });

  const publish = useMutation({
    mutationFn: (id: string) => api.publishWorkflow(id),
    onSuccess: () => { setError(null); toast.success("Workflow published (version bumped)."); refresh(); },
    onError: (err) => fail(err, "Unable to publish workflow"),
  });

  const start = useMutation({
    mutationFn: (id: string) => api.startWorkflowInstance(id, {}),
    onSuccess: () => { setError(null); toast.success("Workflow instance started."); refresh(); },
    onError: (err) => fail(err, "Unable to start workflow"),
  });

  const advance = useMutation({
    mutationFn: (input: { id: string; action: string }) => api.advanceWorkflowInstance(input.id, { action: input.action }),
    onSuccess: () => { setError(null); toast.success("Workflow advanced."); refresh(); },
    onError: (err) => fail(err, "Unable to advance workflow"),
  });

  const workflowColumns: DataTableColumn<WorkflowRow>[] = [
    { id: "name", header: "Workflow", isRowHeader: true, cell: (row) => row.name },
    { id: "subject", header: "Subject", cell: (row) => row.subject_type },
    { id: "steps", header: "Steps", cell: (row) => row.steps.map((s) => s.label ?? s.permission).join(" → ") },
    {
      id: "active",
      header: "Active",
      cell: (row) => (
        <StatusBadge tone={row.is_active ? "success" : "neutral"}>
          {row.is_active ? "Active" : "Inactive"}
        </StatusBadge>
      ),
    },
    {
      id: "published",
      header: "Published",
      cell: (row) =>
        row.is_published ? (
          <span className="text-caption-1-regular text-text-secondary">v{row.version}</span>
        ) : (
          <StatusBadge tone="warning">Draft</StatusBadge>
        ),
    },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <div className="flex gap-1">
          {!row.is_published && canManage && (
            <Button variant="ghost" size="xs" disabled={publish.isPending} onClick={() => publish.mutate(row.id)}>
              Publish
            </Button>
          )}
          {row.is_active && row.is_published && (
            <Button variant="ghost" size="xs" disabled={start.isPending} onClick={() => start.mutate(row.id)}>
              Start instance
            </Button>
          )}
        </div>
      ),
    },
  ];

  const instanceColumns: DataTableColumn<WorkflowInstanceRow>[] = [
    {
      id: "workflow",
      header: "Workflow",
      isRowHeader: true,
      cell: (row) => workflowName.get(row.workflow_id) ?? row.workflow_id.slice(0, 8),
    },
    {
      id: "status",
      header: "Status",
      cell: (row) => (
        <span className="flex items-center gap-1">
          <StatusBadge tone={row.status === "running" ? "info" : row.status === "completed" ? "success" : "neutral"}>
            <span className="capitalize">{row.status}</span>
          </StatusBadge>
          {row.overdue && <StatusBadge tone="danger">SLA overdue</StatusBadge>}
        </span>
      ),
    },
    { id: "step", header: "Current step", cell: (row) => (row.status === "running" ? stepLabel(row) : "—") },
    { id: "started", header: "Started", cell: (row) => formatDateTime(row.created_at) },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <div className="flex gap-1">
          <Button variant="ghost" size="xs" onClick={() => setHistoryFor(historyFor === row.id ? null : row.id)}>
            History
          </Button>
          {row.status === "running" && (
            <>
              <Button variant="ghost" size="xs" disabled={advance.isPending} onClick={() => advance.mutate({ id: row.id, action: "approve" })}>
                Approve step
              </Button>
              <Button
                variant="danger"
                size="xs"
                disabled={advance.isPending}
                onClick={() => {
                  if (window.confirm(`Reject this workflow step for "${row.subject_type}"?`)) advance.mutate({ id: row.id, action: "reject" });
                }}
              >
                Reject
              </Button>
            </>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Workflows"
        description="Multi-step approval workflows. Each step requires its named permission, enforced by the server."
        actions={
          canManage ? (
            <DrawerTrigger isOpen={createOpen} onOpenChange={setCreateOpen}>
              <Button variant="primary" size="small" leadingIcon={RiAddLine}>New workflow</Button>
              <Drawer placement="end" size="lg" aria-label="New workflow">
                <DrawerHeader title="New workflow" description="Approval steps in order. Each step requires its permission code." />
                <DrawerBody className="flex flex-col gap-4 py-2">
                  <Input label="Name" value={name} onChange={setName} placeholder="Asset approval" />
                  <div className="flex flex-col gap-3">
                    {stepDrafts.map((step, index) => (
                      <div key={step.id} className="rounded-2xl border border-border-button-default bg-background-secondary-default p-3">
                        <p className="mb-2 text-caption-1-medium text-text-secondary">Step {index + 1}</p>
                        <div className="grid gap-2 md:grid-cols-2">
                          <Input label="Label" value={step.label} onChange={(v) => updateStep(index, { label: v })} placeholder="Manager approval" />
                          <Select
                            label="Permission required"
                            selectedKey={PERMISSION_SUGGESTIONS.includes(step.permission) ? step.permission : "custom"}
                            onSelectionChange={(key) => {
                              if (String(key) !== "custom") updateStep(index, { permission: String(key) });
                            }}
                          >
                            {PERMISSION_SUGGESTIONS.map((p) => (
                              <SelectItem key={p} id={p}>{p}</SelectItem>
                            ))}
                            <SelectItem id="custom">Custom…</SelectItem>
                          </Select>
                        </div>
                        <div className="mt-2 flex items-center gap-2">
                          <Input label="Permission code" value={step.permission} onChange={(v) => updateStep(index, { permission: v })} placeholder="leave.approve" />
                          <Button
                            variant="danger"
                            size="xs"
                            leadingIcon={RiDeleteBinLine}
                            disabled={stepDrafts.length === 1}
                            onClick={() => setStepDrafts((prev) => prev.filter((_, i) => i !== index))}
                          >
                            Remove
                          </Button>
                        </div>
                      </div>
                    ))}
                    <div>
                      <Button
                        variant="secondary"
                        size="small"
                        leadingIcon={RiAddLine}
                        onClick={() => setStepDrafts((prev) => [...prev, { id: crypto.randomUUID(), label: "", permission: "documents.manage" }])}
                      >
                        Add step
                      </Button>
                    </div>
                  </div>
                  {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
                </DrawerBody>
                <DrawerFooter>
                  <Button variant="primary" disabled={!name.trim() || !stepsValid || create.isPending} onClick={() => create.mutate()}>
                    {create.isPending ? "Creating…" : "Create workflow"}
                  </Button>
                </DrawerFooter>
              </Drawer>
            </DrawerTrigger>
          ) : undefined
        }
      />
      {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}

      <section className="flex flex-col gap-3">
        <div className="min-w-0">
          <h2 className="text-title-3-semibold text-text-primary">Definitions</h2>
          <p className="mt-0.5 text-body-2-regular text-text-secondary">
            Reusable approval templates with ordered steps.
          </p>
        </div>
        <DataTable
          aria-label="Workflow definitions"
          columns={workflowColumns}
          rows={workflows.data?.data ?? []}
          rowId={(row) => row.id}
          isLoading={workflows.isLoading}
          error={
            workflows.isError ? (
              <ErrorState
                message="Workflows could not be loaded."
                retry={
                  <Button variant="secondary" size="small" onClick={() => void workflows.refetch()}>
                    Try again
                  </Button>
                }
              />
            ) : undefined
          }
          empty={<EmptyState icon={RiFlowChart} title="No workflows" body="Define a multi-step approval workflow to get started." />}
        />
      </section>

      <section className="flex flex-col gap-3">
        <div className="min-w-0">
          <h2 className="text-title-3-semibold text-text-primary">Instances</h2>
          <p className="mt-0.5 text-body-2-regular text-text-secondary">
            Running and finished approval flows, with the step each one is on.
          </p>
        </div>
        <DataTable
          aria-label="Workflow instances"
          columns={instanceColumns}
          rows={instances.data?.data ?? []}
          rowId={(row) => row.id}
          isLoading={instances.isLoading}
          error={
            instances.isError ? (
              <ErrorState
                message="Workflow instances could not be loaded."
                retry={
                  <Button variant="secondary" size="small" onClick={() => void instances.refetch()}>
                    Try again
                  </Button>
                }
              />
            ) : undefined
          }
          empty={<EmptyState icon={RiFlowChart} title="No instances" body="Start a published workflow to create one." />}
        />
      </section>

      {historyFor && (
        <SectionCard
          title="Execution history"
          description="Every recorded step transition for the selected instance."
          action={
            <Button variant="ghost" size="xs" onClick={() => setHistoryFor(null)}>
              Close
            </Button>
          }
        >
          <div className="p-5">
            {history.isLoading ? (
              <p className="text-body-2-regular text-text-secondary">Loading history…</p>
            ) : history.isError ? (
              <ErrorState
                message="History could not be loaded."
                retry={
                  <Button variant="secondary" size="small" onClick={() => void history.refetch()}>
                    Try again
                  </Button>
                }
              />
            ) : (history.data?.data ?? []).length === 0 ? (
              <p className="text-body-2-regular text-text-secondary">No events recorded yet.</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {(history.data?.data ?? []).map((event, index) => (
                  <li key={index} className="text-body-2-regular text-text-secondary">
                    Step {String(event.step_index)} · {String(event.action)} · {formatDateTime(String(event.created_at))}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </SectionCard>
      )}
    </div>
  );
}
