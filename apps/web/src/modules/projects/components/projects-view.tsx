"use client";

import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiDeleteBinLine, RiInboxLine } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Chip } from "@workspace/ui/components/base/badges/chip";
import { Input } from "@workspace/ui/components/base/input/input";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { Switch } from "@workspace/ui/components/base/switch/switch";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { formatDate } from "@workspace/shared/format";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { api, ApiError, type ProjectRow } from "@workspace/api-client/client";
import {
  useEmployees,
  useProjectMembers,
  useProjectMilestones,
  useProjects,
  useProjectTasks,
} from "@workspace/api-client/hooks";

import { useAuth } from "@/stores/auth-store";
import { ConfirmDialog } from "@/components/confirm-dialog";

const PROJECT_TONES: Record<string, StatusTone> = {
  planned: "neutral",
  active: "info",
  on_hold: "warning",
  completed: "success",
  cancelled: "danger",
};

const TASK_TONES: Record<string, StatusTone> = {
  todo: "neutral",
  in_progress: "info",
  in_review: "warning",
  done: "success",
  cancelled: "danger",
};

const TASK_STATUSES = ["todo", "in_progress", "in_review", "done", "cancelled"];
const PROJECT_STATUSES = ["planned", "active", "on_hold", "completed", "cancelled"];

function fail(err: unknown, fallback: string) {
  toast.error(err instanceof ApiError ? err.message : fallback);
}

export function ProjectsView() {
  const user = useAuth((state) => state.user);
  const queryClient = useQueryClient();
  const canManage =
    (user?.permissions ?? []).includes(PERMISSIONS.projectsManage) ||
    (user?.permissions ?? []).includes(PERMISSIONS.all);
  const projects = useProjects();
  const employees = useEmployees({ page: 1, per_page: 200 });
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const nameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of employees.data?.data ?? []) {
      map.set(row.id, `${row.first_name} ${row.last_name}`.trim());
    }
    return map;
  }, [employees.data]);

  const rows: ProjectRow[] = projects.data?.data ?? [];
  const selected = rows.find((row) => row.id === selectedId) ?? rows[0] ?? null;

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["projects"] });
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Projects"
        description="Project portfolio, tasks, members and milestones."
      />
      {canManage && <CreateProjectForm onCreated={(id) => { setSelectedId(id); invalidate(); }} />}
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(280px,1fr)_2fr]">
        <SectionCard title="Projects" description="Select a project to manage its work.">
          {projects.isError ? (
            <ErrorState
              title="Unable to load projects"
              retry={
                <Button variant="secondary" size="small" onClick={() => void projects.refetch()}>
                  Retry
                </Button>
              }
            />
          ) : projects.isPending ? (
            <div className="flex flex-col gap-3 p-5">
              <Skeleton shape="text" className="w-2/3" />
              <Skeleton shape="text" className="w-1/2" />
            </div>
          ) : rows.length === 0 ? (
            <EmptyState
              icon={RiInboxLine}
              title="No projects yet"
              body={canManage ? "Create the first project above." : "Projects you own or belong to will appear here."}
            />
          ) : (
            <ul className="divide-y divide-separator-border">
              {rows.map((row) => (
                <li key={row.id}>
                  <button
                    type="button"
                    aria-current={selected?.id === row.id || undefined}
                    className="flex w-full flex-wrap items-center gap-2 px-5 py-3 text-start outline-none hover:bg-background-secondary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                    onClick={() => setSelectedId(row.id)}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body-2-medium text-text-primary">
                        {row.name}
                      </span>
                      <span className="block text-caption-1-regular text-text-tertiary">
                        {row.code}
                        {row.end_date ? ` · due ${formatDate(row.end_date)}` : ""}
                      </span>
                    </span>
                    <StatusBadge tone={PROJECT_TONES[row.status] ?? "neutral"}>
                      {row.status.replaceAll("_", " ")}
                    </StatusBadge>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
        {selected && (
          <ProjectDetail
            project={selected}
            canManage={canManage}
            nameById={nameById}
            employees={employees.data?.data ?? []}
            onChanged={invalidate}
          />
        )}
      </div>
    </div>
  );
}

function CreateProjectForm({ onCreated }: { onCreated: (id: string) => void }) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [budget, setBudget] = useState("");
  const create = useMutation({
    mutationFn: () =>
      api.createProject({
        code: code.trim(),
        name: name.trim(),
        start_date: startDate || null,
        end_date: endDate || null,
        budget_amount: budget.trim() || null,
      }),
    onSuccess: (result) => {
      toast.success("Project created.");
      onCreated(result.data.id);
    },
    onError: (err) => fail(err, "Unable to create project"),
  });
  const valid = code.trim() !== "" && name.trim() !== "" && (budget.trim() === "" || Number(budget) >= 0);

  return (
    <SectionCard title="New project" description="Create a project, then add its team, tasks and milestones.">
      <div className="flex flex-col gap-4 p-5">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <Input label="Code" value={code} onChange={setCode} placeholder="PRJ-2026-01" />
          <Input label="Name" value={name} onChange={setName} placeholder="Core banking migration" />
          <div className="flex flex-col gap-1">
            <label htmlFor="project-start" className="text-body-2-medium text-text-secondary">Starts</label>
            <input
              id="project-start"
              type="date"
              className="h-9 rounded-lg border border-border-button-default bg-background-primary-default px-2 text-body-2-medium text-text-primary outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="project-end" className="text-body-2-medium text-text-secondary">Ends</label>
            <input
              id="project-end"
              type="date"
              className="h-9 rounded-lg border border-border-button-default bg-background-primary-default px-2 text-body-2-medium text-text-primary outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </div>
        </div>
        <Input label="Budget (optional)" value={budget} onChange={setBudget} placeholder="0" />
        <div>
          <Button variant="primary" size="small" disabled={!valid || create.isPending} onClick={() => create.mutate()}>
            {create.isPending ? "Creating…" : "Create project"}
          </Button>
        </div>
      </div>
    </SectionCard>
  );
}

interface EmployeeOption {
  id: string;
  first_name: string;
  last_name: string;
}

function ProjectDetail({
  project,
  canManage,
  nameById,
  employees,
  onChanged,
}: {
  project: ProjectRow;
  canManage: boolean;
  nameById: Map<string, string>;
  employees: EmployeeOption[];
  onChanged: () => void;
}) {
  const queryClient = useQueryClient();
  const tasks = useProjectTasks(project.id);
  const members = useProjectMembers(project.id);
  const milestones = useProjectMilestones(project.id);
  const [confirmDeleteTaskId, setConfirmDeleteTaskId] = useState<string | null>(null);
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskAssignee, setNewTaskAssignee] = useState<string | null>(null);
  const [memberId, setMemberId] = useState<string | null>(null);
  const [milestoneTitle, setMilestoneTitle] = useState("");

  const refresh = () => {
    onChanged();
    void queryClient.invalidateQueries({ queryKey: ["projects", project.id] });
  };
  const setStatus = useMutation({
    mutationFn: (status: string) => api.updateProject(project.id, { status }),
    onSuccess: () => { toast.success("Project updated."); refresh(); },
    onError: (err) => fail(err, "Unable to update project"),
  });
  const addTask = useMutation({
    mutationFn: () => api.createTask(project.id, { title: newTaskTitle.trim(), assignee_employee_id: newTaskAssignee }),
    onSuccess: () => { setNewTaskTitle(""); setNewTaskAssignee(null); toast.success("Task added."); refresh(); },
    onError: (err) => fail(err, "Unable to add task"),
  });
  const updateTask = useMutation({
    mutationFn: (vars: { taskId: string; status: string }) =>
      api.updateTask(project.id, vars.taskId, { status: vars.status }),
    onSuccess: () => { toast.success("Task updated."); refresh(); },
    onError: (err) => fail(err, "Unable to update task"),
  });
  const deleteTask = useMutation({
    mutationFn: (taskId: string) => api.deleteTask(project.id, taskId),
    onSuccess: () => { toast.success("Task deleted."); refresh(); },
    onError: (err) => fail(err, "Unable to delete task"),
  });
  const addMember = useMutation({
    mutationFn: () => api.addProjectMember(project.id, { employee_id: memberId ?? "" }),
    onSuccess: () => { setMemberId(null); toast.success("Member added."); refresh(); },
    onError: (err) => fail(err, "Unable to add member"),
  });
  const removeMember = useMutation({
    mutationFn: (employeeId: string) => api.removeProjectMember(project.id, employeeId),
    onSuccess: () => { toast.success("Member removed."); refresh(); },
    onError: (err) => fail(err, "Unable to remove member"),
  });
  const addMilestone = useMutation({
    mutationFn: () => api.createMilestone(project.id, { title: milestoneTitle.trim() }),
    onSuccess: () => { setMilestoneTitle(""); toast.success("Milestone added."); refresh(); },
    onError: (err) => fail(err, "Unable to add milestone"),
  });
  const toggleMilestone = useMutation({
    mutationFn: (vars: { milestoneId: string; done: boolean }) =>
      api.updateMilestone(project.id, vars.milestoneId, { done: vars.done }),
    onSuccess: () => refresh(),
    onError: (err) => fail(err, "Unable to update milestone"),
  });

  const employeeSelect = (value: string | null, onChange: (v: string | null) => void, label: string) => (
    <Select label={label} selectedKey={value ?? undefined} onSelectionChange={(key) => onChange(key ? String(key) : null)}>
      {employees.map((e) => (
        <SelectItem key={e.id} id={e.id}>
          {`${e.first_name} ${e.last_name}`.trim()}
        </SelectItem>
      ))}
    </Select>
  );

  return (
    <div className="flex flex-col gap-4">
      <SectionCard
        title={project.name}
        description={`${project.code}${project.description ? ` · ${project.description}` : ""}`}
        action={
          canManage ? (
            <Select
              label="Status"
              selectedKey={project.status}
              onSelectionChange={(key) => key && setStatus.mutate(String(key))}
            >
              {PROJECT_STATUSES.map((s) => (
                <SelectItem key={s} id={s}>{s.replaceAll("_", " ")}</SelectItem>
              ))}
            </Select>
          ) : (
            <Chip variant="subtle" color="lime">{project.status.replaceAll("_", " ")}</Chip>
          )
        }
      >
        <div className="px-5 pb-5 text-body-2-regular text-text-secondary">
          {project.start_date && <span>Starts {formatDate(project.start_date)} </span>}
          {project.end_date && <span>· Ends {formatDate(project.end_date)} </span>}
          {project.budget_amount && <span>· Budget {project.currency} {project.budget_amount}</span>}
          {project.owner_employee_id && nameById.get(project.owner_employee_id) && (
            <span> · Owner {nameById.get(project.owner_employee_id)}</span>
          )}
        </div>
      </SectionCard>

      <SectionCard title="Tasks" description="Work items for this project.">
        {tasks.isError ? (
          <ErrorState
            title="Unable to load tasks"
            retry={<Button variant="secondary" size="small" onClick={() => void tasks.refetch()}>Retry</Button>}
          />
        ) : tasks.isPending ? (
          <div className="p-5"><Skeleton shape="text" className="w-2/3" /></div>
        ) : (tasks.data?.data ?? []).length === 0 ? (
          <EmptyState icon={RiInboxLine} title="No tasks yet" body={canManage ? "Add the first task below." : "Tasks will appear here once created."} />
        ) : (
          <ul className="divide-y divide-separator-border">
            {(tasks.data?.data ?? []).map((task) => (
              <li key={task.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block text-body-2-medium text-text-primary">{task.title}</span>
                  <span className="block text-caption-1-regular text-text-tertiary">
                    {task.assignee_employee_id ? (nameById.get(task.assignee_employee_id) ?? "Unassigned") : "Unassigned"}
                    {task.due_date ? ` · due ${formatDate(task.due_date)}` : ""}
                  </span>
                </span>
                {canManage ? (
                  <Select
                    label="Task status"
                    selectedKey={task.status}
                    onSelectionChange={(key) => key && updateTask.mutate({ taskId: task.id, status: String(key) })}
                  >
                    {TASK_STATUSES.map((s) => (
                      <SelectItem key={s} id={s}>{s.replaceAll("_", " ")}</SelectItem>
                    ))}
                  </Select>
                ) : (
                  <StatusBadge tone={TASK_TONES[task.status] ?? "neutral"}>{task.status.replaceAll("_", " ")}</StatusBadge>
                )}
                {canManage && (
                  <Button
                    variant="ghost"
                    size="xs"
                    aria-label={`Delete task ${task.title}`}
                    leadingIcon={RiDeleteBinLine}
                    onClick={() => setConfirmDeleteTaskId(task.id)}
                  >
                    Delete
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {canManage && (
          <div className="flex flex-wrap items-end gap-3 border-t border-separator-border p-5">
            <Input label="New task" value={newTaskTitle} onChange={setNewTaskTitle} placeholder="Task title" />
            {employeeSelect(newTaskAssignee, setNewTaskAssignee, "Assignee")}
            <Button
              variant="primary"
              size="small"
              disabled={newTaskTitle.trim() === "" || addTask.isPending}
              onClick={() => addTask.mutate()}
            >
              {addTask.isPending ? "Adding…" : "Add task"}
            </Button>
          </div>
        )}
      </SectionCard>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <SectionCard title="Members" description="People assigned to this project.">
          {members.isError ? (
            <ErrorState
              title="Unable to load members"
              retry={<Button variant="secondary" size="small" onClick={() => void members.refetch()}>Retry</Button>}
            />
          ) : members.isPending ? (
            <div className="p-5"><Skeleton shape="text" className="w-2/3" /></div>
          ) : (members.data?.data ?? []).length === 0 ? (
            <EmptyState icon={RiInboxLine} title="No members yet" body="Add team members below." />
          ) : (
            <ul className="divide-y divide-separator-border">
              {(members.data?.data ?? []).map((member) => (
                <li key={member.employee_id} className="flex items-center gap-3 px-5 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="block text-body-2-medium text-text-primary">
                      {nameById.get(member.employee_id) ?? member.employee_id}
                    </span>
                    <span className="block text-caption-1-regular text-text-tertiary">{member.role}</span>
                  </span>
                  {canManage && (
                    <Button
                      variant="ghost"
                      size="xs"
                      aria-label={`Remove ${nameById.get(member.employee_id) ?? "member"} from project`}
                      onClick={() => removeMember.mutate(member.employee_id)}
                    >
                      Remove
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {canManage && (
            <div className="flex flex-wrap items-end gap-3 border-t border-separator-border p-5">
              {employeeSelect(memberId, setMemberId, "Employee")}
              <Button variant="primary" size="small" disabled={!memberId || addMember.isPending} onClick={() => addMember.mutate()}>
                {addMember.isPending ? "Adding…" : "Add member"}
              </Button>
            </div>
          )}
        </SectionCard>

        <SectionCard title="Milestones" description="Key dates for this project.">
          {milestones.isError ? (
            <ErrorState
              title="Unable to load milestones"
              retry={<Button variant="secondary" size="small" onClick={() => void milestones.refetch()}>Retry</Button>}
            />
          ) : milestones.isPending ? (
            <div className="p-5"><Skeleton shape="text" className="w-2/3" /></div>
          ) : (milestones.data?.data ?? []).length === 0 ? (
            <EmptyState icon={RiInboxLine} title="No milestones yet" body="Add the first milestone below." />
          ) : (
            <ul className="divide-y divide-separator-border">
              {(milestones.data?.data ?? []).map((milestone) => (
                <li key={milestone.id} className="flex items-center gap-3 px-5 py-3">
                  <Switch
                    size="sm"
                    aria-label={`Mark milestone done: ${milestone.title}`}
                    isSelected={milestone.done}
                    isDisabled={!canManage || toggleMilestone.isPending}
                    onChange={(done) => toggleMilestone.mutate({ milestoneId: milestone.id, done })}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-body-2-medium text-text-primary">{milestone.title}</span>
                    {milestone.due_date && (
                      <span className="block text-caption-1-regular text-text-tertiary">
                        Due {formatDate(milestone.due_date)}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {canManage && (
            <div className="flex flex-wrap items-end gap-3 border-t border-separator-border p-5">
              <Input label="New milestone" value={milestoneTitle} onChange={setMilestoneTitle} placeholder="Milestone title" />
              <Button
                variant="primary"
                size="small"
                disabled={milestoneTitle.trim() === "" || addMilestone.isPending}
                onClick={() => addMilestone.mutate()}
              >
                {addMilestone.isPending ? "Adding…" : "Add milestone"}
              </Button>
            </div>
          )}
        </SectionCard>
      </div>

      <ConfirmDialog
        open={confirmDeleteTaskId !== null}
        title="Delete this task?"
        description="The task will be permanently removed from the project."
        confirmLabel="Delete task"
        onConfirm={() => {
          if (confirmDeleteTaskId) deleteTask.mutate(confirmDeleteTaskId);
          setConfirmDeleteTaskId(null);
        }}
        onCancel={() => setConfirmDeleteTaskId(null)}
      />
    </div>
  );
}
