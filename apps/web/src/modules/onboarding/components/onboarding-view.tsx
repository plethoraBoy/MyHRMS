"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { CalendarDate } from "@internationalized/date";
import { RiAddLine, RiUserAddLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { DatePicker } from "@workspace/ui/components/base/date-picker/date-picker";
import { Input } from "@workspace/ui/components/base/input/input";
import { ProgressBar } from "@workspace/ui/components/base/progress/progress";
import { Textarea } from "@workspace/ui/components/base/textarea/textarea";
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader, DrawerTrigger } from "@workspace/ui/components/base/drawer/drawer";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { formatDate, formatDateTime, fullName } from "@workspace/shared/format";
import type { OnboardingCaseRow, OnboardingTaskRow, OnboardingTemplateRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { useEmployees, useOnboardingCase, useOnboardingCases, useOnboardingTemplates } from "@workspace/api-client/hooks";

import { useAuth } from "@/stores/auth-store";

const CASE_TONE: Record<OnboardingCaseRow["status"], StatusTone> = {
  pending: "warning",
  in_progress: "info",
  completed: "success",
  cancelled: "neutral",
};

const TASK_TONE: Record<OnboardingTaskRow["status"], StatusTone> = {
  pending: "warning",
  in_progress: "info",
  done: "success",
  skipped: "neutral",
};

const sentence = (value: string) =>
  value.replaceAll("_", " ").replace(/^./, (first) => first.toUpperCase());

/** Client mirror of the backend state machine. The server still decides. */
function nextCaseActions(status: OnboardingCaseRow["status"]): { status: string; label: string }[] {
  switch (status) {
    case "pending":
      return [
        { status: "in_progress", label: "Start" },
        { status: "cancelled", label: "Cancel" },
      ];
    case "in_progress":
      return [
        { status: "completed", label: "Complete" },
        { status: "cancelled", label: "Cancel" },
      ];
    default:
      return [];
  }
}

function nextTaskActions(status: OnboardingTaskRow["status"]): { status: string; label: string }[] {
  switch (status) {
    case "pending":
      return [
        { status: "in_progress", label: "Start" },
        { status: "done", label: "Done" },
        { status: "skipped", label: "Skip" },
      ];
    case "in_progress":
      return [
        { status: "done", label: "Done" },
        { status: "skipped", label: "Skip" },
      ];
    default:
      return [];
  }
}

/** One task title per line; append "| N" to set the due-date offset in days. */
function parseTemplateTasks(value: string) {
  return value
    .split("\n")
    .map((line) => line.split("|"))
    .map(([title, days]) => ({ title: title?.trim() ?? "", days: Number(days?.trim()) }))
    .filter((task) => task.title.length > 0)
    .map((task) => ({ title: task.title, offset_days: Number.isFinite(task.days) ? task.days : 0 }));
}

export function OnboardingView() {
  const user = useAuth((state) => state.user);
  const permissions = user?.permissions ?? [];
  const canManage = permissions.includes(PERMISSIONS.onboardingManage) || permissions.includes("*");
  const queryClient = useQueryClient();

  const [kindFilter, setKindFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const cases = useOnboardingCases({
    kind: kindFilter === "all" ? undefined : kindFilter,
    status: statusFilter === "all" ? undefined : statusFilter,
    page: 1,
    per_page: 100,
  });
  const templates = useOnboardingTemplates();
  const employees = useEmployees({ page: 1, per_page: 100 });

  const [viewId, setViewId] = useState<string | null>(null);
  const detail = useOnboardingCase(viewId);

  const [employeeId, setEmployeeId] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [startDate, setStartDate] = useState<CalendarDate | null>(null);

  const [templateKind, setTemplateKind] = useState<"onboarding" | "offboarding">("onboarding");
  const [templateName, setTemplateName] = useState("");
  const [taskLines, setTaskLines] = useState("");

  const [error, setError] = useState<string | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["onboarding"] });

  const createCase = useMutation({
    mutationFn: () =>
      api.createOnboardingCase({
        employee_id: employeeId,
        template_id: templateId,
        start_date: startDate?.toString() ?? "",
      }),
    onSuccess: () => {
      setEmployeeId("");
      setTemplateId("");
      setStartDate(null);
      setError(null);
      toast.success("Checklist started.");
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to start the case"),
  });

  const createTemplate = useMutation({
    mutationFn: () =>
      api.createOnboardingTemplate({
        kind: templateKind,
        name: templateName,
        tasks: parseTemplateTasks(taskLines),
      }),
    onSuccess: () => {
      setTemplateName("");
      setTaskLines("");
      setError(null);
      toast.success("Template created.");
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create the template"),
  });

  const setCaseStatus = useMutation({
    mutationFn: (status: string) => api.setOnboardingCaseStatus(viewId as string, { status }),
    onSuccess: () => {
      setError(null);
      toast.success("Checklist updated.");
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to change the case"),
  });

  const setTaskStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) => api.setOnboardingTaskStatus(id, { status }),
    onSuccess: () => {
      setError(null);
      toast.success("Task updated.");
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to change the task"),
  });

  const employeeName = (id: string) => {
    const employee = (employees.data?.data ?? []).find((row) => row.id === id);
    return employee ? fullName(employee) : "Employee";
  };

  const openCase = detail.data?.data.case;
  const openTasks = detail.data?.data.tasks ?? [];

  const columns: DataTableColumn<OnboardingCaseRow>[] = [
    {
      id: "kind",
      header: "Checklist",
      isRowHeader: true,
      cell: (row) => (
        <span className="text-body-2-medium text-text-primary">
          {row.kind === "onboarding" ? "Onboarding" : "Offboarding"}
        </span>
      ),
    },
    { id: "employee", header: "Employee", cell: (row) => employeeName(row.employee_id) },
    {
      id: "progress",
      header: "Tasks",
      cell: (row) => (
        <span className="tabular-nums text-body-2-regular text-text-secondary">
          {row.done_tasks} / {row.total_tasks}
        </span>
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: (row) => <StatusBadge tone={CASE_TONE[row.status]}>{sentence(row.status)}</StatusBadge>,
    },
    { id: "start", header: "Starts", cell: (row) => formatDate(row.start_date) },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <div className="flex justify-end">
          <Button variant="secondary" size="xs" onClick={() => setViewId(row.id)}>
            View
          </Button>
        </div>
      ),
    },
  ];

  const templateColumns: DataTableColumn<OnboardingTemplateRow>[] = [
    { id: "name", header: "Template", isRowHeader: true, cell: (row) => row.name },
    { id: "kind", header: "Kind", cell: (row) => (row.kind === "onboarding" ? "Onboarding" : "Offboarding") },
    { id: "tasks", header: "Tasks", cell: (row) => row.task_count },
    { id: "created", header: "Created", cell: (row) => formatDateTime(row.created_at) },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Onboarding"
        description="Run onboarding and offboarding checklists with every task owned and tracked."
        actions={
          canManage && (
            <>
              <DrawerTrigger>
                <Button variant="secondary" size="small" leadingIcon={RiAddLine}>
                  New template
                </Button>
                <Drawer placement="end" size="lg" aria-label="New checklist template">
                  <DrawerHeader title="New template" description="Tasks are copied into each case when it starts." />
                  <DrawerBody className="flex flex-col gap-4 py-2">
                    <Select label="Kind" selectedKey={templateKind} onSelectionChange={(key) => setTemplateKind(String(key) as "onboarding" | "offboarding")}>
                      <SelectItem id="onboarding">Onboarding</SelectItem>
                      <SelectItem id="offboarding">Offboarding</SelectItem>
                    </Select>
                    <Input label="Template name" value={templateName} onChange={setTemplateName} placeholder="Engineer start" />
                    <Textarea
                      label="Tasks"
                      value={taskLines}
                      onChange={setTaskLines}
                      rows={5}
                      placeholder={"Sign contract\nLaptop handover | 7\nTeam introduction | 1"}
                    />
                    <p className="text-caption-1-regular text-text-tertiary">
                      One task per line. Add “| N” to set the due date N days after the case start; use negative N for offboarding.
                    </p>
                    {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
                  </DrawerBody>
                  <DrawerFooter>
                    <Button
                      variant="primary"
                      disabled={!templateName.trim() || createTemplate.isPending}
                      onClick={() => createTemplate.mutate()}
                    >
                      {createTemplate.isPending ? "Creating…" : "Create template"}
                    </Button>
                  </DrawerFooter>
                </Drawer>
              </DrawerTrigger>

              <DrawerTrigger>
                <Button variant="primary" size="small" leadingIcon={RiUserAddLine}>
                  Start checklist
                </Button>
                <Drawer placement="end" size="lg" aria-label="Start an onboarding case">
                  <DrawerHeader title="Start checklist" description="Pick the employee and the template to run." />
                  <DrawerBody className="flex flex-col gap-4 py-2">
                    <Select label="Employee" selectedKey={employeeId || "none"} onSelectionChange={(key) => setEmployeeId(String(key) === "none" ? "" : String(key))}>
                      <SelectItem id="none">Select an employee</SelectItem>
                      {(employees.data?.data ?? []).map((employee) => (
                        <SelectItem key={employee.id} id={employee.id}>
                          {fullName(employee)} · {employee.employee_number}
                        </SelectItem>
                      ))}
                    </Select>
                    <Select label="Template" selectedKey={templateId || "none"} onSelectionChange={(key) => setTemplateId(String(key) === "none" ? "" : String(key))}>
                      <SelectItem id="none">Select a template</SelectItem>
                      {(templates.data?.data ?? []).map((template) => (
                        <SelectItem key={template.id} id={template.id}>
                          {template.name} · {template.kind}
                        </SelectItem>
                      ))}
                    </Select>
                    <div className="flex flex-col gap-1">
                      <span className="text-body-medium text-text-primary">Start date</span>
                      <DatePicker aria-label="Start date" value={startDate} onChange={setStartDate} />
                    </div>
                    {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
                  </DrawerBody>
                  <DrawerFooter>
                    <Button
                      variant="primary"
                      disabled={!employeeId || !templateId || !startDate || createCase.isPending}
                      onClick={() => createCase.mutate()}
                    >
                      {createCase.isPending ? "Starting…" : "Start checklist"}
                    </Button>
                  </DrawerFooter>
                </Drawer>
              </DrawerTrigger>
            </>
          )
        }
      />

      <Tabs aria-label="Onboarding views">
        <TabList>
          <Tab id="cases">Checklists</Tab>
          {canManage && <Tab id="templates">Templates</Tab>}
        </TabList>

        <TabPanel id="cases">
          <DataTable
            aria-label="Onboarding checklists"
            columns={columns}
            rows={cases.data?.data ?? []}
            rowId={(row) => row.id}
            isLoading={cases.isLoading}
            error={
              cases.isError ? (
                <ErrorState
                  message="Unable to load checklists"
                  retry={<Button variant="secondary" size="small" onClick={() => cases.refetch()}>Try again</Button>}
                />
              ) : undefined
            }
            empty={<EmptyState icon={RiUserAddLine} title="No checklists" body="Start an onboarding or offboarding checklist to track each step." />}
            toolbar={
              <>
                <Select aria-label="Filter by kind" selectedKey={kindFilter} onSelectionChange={(key) => setKindFilter(String(key))} className="w-40">
                  <SelectItem id="all">All kinds</SelectItem>
                  <SelectItem id="onboarding">Onboarding</SelectItem>
                  <SelectItem id="offboarding">Offboarding</SelectItem>
                </Select>
                <Select aria-label="Filter by status" selectedKey={statusFilter} onSelectionChange={(key) => setStatusFilter(String(key))} className="w-44">
                  <SelectItem id="all">All statuses</SelectItem>
                  <SelectItem id="pending">Pending</SelectItem>
                  <SelectItem id="in_progress">In progress</SelectItem>
                  <SelectItem id="completed">Completed</SelectItem>
                  <SelectItem id="cancelled">Cancelled</SelectItem>
                </Select>
              </>
            }
            onResetFilters={() => {
              setKindFilter("all");
              setStatusFilter("all");
            }}
            filtersActive={kindFilter !== "all" || statusFilter !== "all"}
          />
        </TabPanel>

        {canManage && (
          <TabPanel id="templates">
            <DataTable
              aria-label="Checklist templates"
              columns={templateColumns}
              rows={templates.data?.data ?? []}
              rowId={(row) => row.id}
              isLoading={templates.isLoading}
              error={
                templates.isError ? (
                  <ErrorState
                    message="Unable to load templates"
                    retry={<Button variant="secondary" size="small" onClick={() => templates.refetch()}>Try again</Button>}
                  />
                ) : undefined
              }
              empty={<EmptyState icon={RiAddLine} title="No templates" body="Create a template once and reuse it for every hire or exit." />}
            />
          </TabPanel>
        )}
      </Tabs>

      <DrawerTrigger isOpen={viewId !== null} onOpenChange={(isOpen) => !isOpen && setViewId(null)}>
        <span className="hidden" aria-hidden />
        <Drawer placement="end" size="lg" aria-label="Checklist detail">
          <DrawerHeader
            title={openCase ? `${openCase.kind === "onboarding" ? "Onboarding" : "Offboarding"} · ${employeeName(openCase.employee_id)}` : "Checklist"}
            description={openCase ? `Starts ${formatDate(openCase.start_date)}` : undefined}
          />
          <DrawerBody className="flex flex-col gap-4 py-2">
            {detail.isLoading ? (
              <p className="text-body-2-regular text-text-secondary">Loading…</p>
            ) : detail.isError ? (
              <ErrorState
                message="Unable to load this checklist"
                retry={<Button variant="secondary" size="small" onClick={() => detail.refetch()}>Try again</Button>}
              />
            ) : (
              <>
                {openCase && (
                  <div className="flex flex-col gap-3 rounded-2xl border border-separator-border bg-background-secondary-default p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge tone={CASE_TONE[openCase.status]}>{sentence(openCase.status)}</StatusBadge>
                      <span className="text-body-2-regular text-text-secondary">
                        {openCase.done_tasks} of {openCase.total_tasks} tasks done
                      </span>
                    </div>
                    <ProgressBar
                      aria-label="Checklist progress"
                      value={openCase.total_tasks > 0 ? (openCase.done_tasks / openCase.total_tasks) * 100 : 0}
                      size="sm"
                    />
                    {canManage && nextCaseActions(openCase.status).length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {nextCaseActions(openCase.status).map((action) => (
                          <Button
                            key={action.status}
                            variant="secondary"
                            size="xs"
                            disabled={setCaseStatus.isPending}
                            onClick={() => setCaseStatus.mutate(action.status)}
                          >
                            {action.label}
                          </Button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {openTasks.length === 0 ? (
                  <p className="py-4 text-center text-body-2-regular text-text-tertiary">This checklist has no tasks.</p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {openTasks.map((task) => (
                      <li key={task.id} className="rounded-xl border border-separator-border p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-col">
                            <span className="text-body-2-medium text-text-primary">
                              {task.title}
                              {!task.is_required && <span className="text-caption-1-regular text-text-tertiary"> · optional</span>}
                            </span>
                            <span className="text-caption-1-regular text-text-tertiary">
                              {task.due_date ? `Due ${formatDate(task.due_date)}` : "No due date"}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1">
                            <StatusBadge tone={TASK_TONE[task.status]}>{sentence(task.status)}</StatusBadge>
                            {nextTaskActions(task.status).map((action) => (
                              <Button
                                key={action.status}
                                variant="ghost"
                                size="xs"
                                disabled={setTaskStatus.isPending}
                                onClick={() => setTaskStatus.mutate({ id: task.id, status: action.status })}
                              >
                                {action.label}
                              </Button>
                            ))}
                          </div>
                        </div>
                        {task.description && (
                          <p className="mt-1 whitespace-pre-wrap text-body-2-regular text-text-secondary">{task.description}</p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}

                {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
              </>
            )}
          </DrawerBody>
        </Drawer>
      </DrawerTrigger>
    </div>
  );
}
