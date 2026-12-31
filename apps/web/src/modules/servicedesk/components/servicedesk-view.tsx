"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiQuestionAnswerLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Textarea } from "@workspace/ui/components/base/textarea/textarea";
import { Checkbox } from "@workspace/ui/components/base/checkbox/checkbox";
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader, DrawerTrigger } from "@workspace/ui/components/base/drawer/drawer";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { formatDateTime } from "@workspace/shared/format";
import type { ServiceDeskCategoryRow, ServiceDeskTicketRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { useServiceDeskCategories, useServiceDeskTicket, useServiceDeskTickets } from "@workspace/api-client/hooks";

import { useAuth } from "@/stores/auth-store";

const STATUS_TONE: Record<ServiceDeskTicketRow["status"], StatusTone> = {
  open: "warning",
  in_progress: "info",
  resolved: "success",
  closed: "neutral",
  cancelled: "neutral",
};

const PRIORITY_TONE: Record<ServiceDeskTicketRow["priority"], StatusTone> = {
  low: "neutral",
  normal: "info",
  high: "warning",
  urgent: "danger",
};

/** Client mirror of the backend state machine. The server still decides. */
function nextActions(status: ServiceDeskTicketRow["status"], manage: boolean): { status: string; label: string }[] {
  if (manage) {
    switch (status) {
      case "open":
        return [
          { status: "in_progress", label: "Pick up" },
          { status: "cancelled", label: "Cancel" },
        ];
      case "in_progress":
        return [
          { status: "resolved", label: "Resolve" },
          { status: "cancelled", label: "Cancel" },
        ];
      case "resolved":
        return [
          { status: "closed", label: "Close" },
          { status: "open", label: "Reopen" },
        ];
      default:
        return [];
    }
  }
  switch (status) {
    case "open":
    case "in_progress":
      return [{ status: "cancelled", label: "Cancel" }];
    case "resolved":
      return [{ status: "open", label: "Reopen" }];
    default:
      return [];
  }
}

export function ServiceDeskView() {
  const user = useAuth((state) => state.user);
  const permissions = user?.permissions ?? [];
  const canManage = permissions.includes(PERMISSIONS.serviceDeskManage) || permissions.includes("*");
  const queryClient = useQueryClient();

  const [statusFilter, setStatusFilter] = useState("all");
  const [priorityFilter, setPriorityFilter] = useState("all");
  const tickets = useServicekTicketsSafe(statusFilter, priorityFilter);
  const categories = useServiceDeskCategories();

  const [viewId, setViewId] = useState<string | null>(null);
  const ticketDetail = useServiceDeskTicket(viewId);

  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [priority, setPriority] = useState("normal");
  const [categoryName, setCategoryName] = useState("");
  const [categoryDescription, setCategoryDescription] = useState("");
  const [comment, setComment] = useState("");
  const [internalNote, setInternalNote] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["servicedesk"] });

  const createTicket = useMutation({
    mutationFn: () =>
      api.createServiceDeskTicket({
        subject,
        description: description || undefined,
        category_id: categoryId || undefined,
        priority,
      }),
    onSuccess: () => {
      setSubject("");
      setDescription("");
      setCategoryId("");
      setPriority("normal");
      setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to raise the ticket"),
  });

  const changeStatus = useMutation({
    mutationFn: (status: string) => api.setServiceDeskTicketStatus(viewId as string, { status }),
    onSuccess: () => {
      setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to change status"),
  });

  const addComment = useMutation({
    mutationFn: () => api.addServiceDeskComment(viewId as string, { body: comment, is_internal: internalNote }),
    onSuccess: () => {
      setComment("");
      setInternalNote(false);
      setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to add the comment"),
  });

  const assign = useMutation({
    mutationFn: (assignee: string | null) => api.assignServiceDeskTicket(viewId as string, { assignee_user_id: assignee }),
    onSuccess: () => {
      setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to change the assignee"),
  });

  const createCategory = useMutation({
    mutationFn: () => api.createServiceDeskCategory({ name: categoryName, description: categoryDescription || undefined }),
    onSuccess: () => {
      setCategoryName("");
      setCategoryDescription("");
      setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create the category"),
  });

  const categoryLabel = (id: string | null) =>
    id ? ((categories.data?.data ?? []).find((category) => category.id === id)?.name ?? "Uncategorised") : "Uncategorised";

  const openTicket = ticketDetail.data?.data.ticket;
  const ticketComments = ticketDetail.data?.data.comments ?? [];

  const columns: DataTableColumn<ServiceDeskTicketRow>[] = [
    { id: "subject", header: "Ticket", isRowHeader: true, cell: (row) => row.subject },
    {
      id: "priority",
      header: "Priority",
      cell: (row) => <StatusBadge tone={PRIORITY_TONE[row.priority]}>{row.priority}</StatusBadge>,
    },
    {
      id: "status",
      header: "Status",
      cell: (row) => <StatusBadge tone={STATUS_TONE[row.status]}>{row.status.replaceAll("_", " ")}</StatusBadge>,
    },
    { id: "created", header: "Raised", cell: (row) => formatDateTime(row.created_at) },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <Button variant="secondary" size="xs" onClick={() => setViewId(row.id)}>
          View
        </Button>
      ),
    },
  ];

  const categoryColumns: DataTableColumn<ServiceDeskCategoryRow>[] = [
    { id: "name", header: "Category", isRowHeader: true, cell: (row) => row.name },
    { id: "description", header: "Description", cell: (row) => row.description || "—" },
    { id: "created", header: "Created", cell: (row) => formatDateTime(row.created_at) },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Service desk"
        description="Raise requests with HR and follow them through to resolution."
        actions={
          <DrawerTrigger>
            <Button variant="primary" size="small" leadingIcon={RiAddLine}>
              New ticket
            </Button>
            <Drawer placement="end" size="lg" aria-label="New service desk ticket">
              <DrawerHeader title="New ticket" description="Tell HR what you need." />
              <DrawerBody className="flex flex-col gap-4 py-2">
                <Input label="Subject" value={subject} onChange={setSubject} placeholder="Payslip correction" />
                <div className="grid grid-cols-2 gap-3">
                  <Select
                    label="Category"
                    selectedKey={categoryId || "none"}
                    onSelectionChange={(key) => setCategoryId(String(key) === "none" ? "" : String(key))}
                  >
                    <SelectItem id="none">Uncategorised</SelectItem>
                    {(categories.data?.data ?? []).map((category) => (
                      <SelectItem key={category.id} id={category.id}>
                        {category.name}
                      </SelectItem>
                    ))}
                  </Select>
                  <Select label="Priority" selectedKey={priority} onSelectionChange={(key) => setPriority(String(key))}>
                    <SelectItem id="low">Low</SelectItem>
                    <SelectItem id="normal">Normal</SelectItem>
                    <SelectItem id="high">High</SelectItem>
                    <SelectItem id="urgent">Urgent</SelectItem>
                  </Select>
                </div>
                <Textarea label="Description" value={description} onChange={setDescription} rows={3} placeholder="Add any detail that helps HR resolve this." />
                {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
              </DrawerBody>
              <DrawerFooter>
                <Button variant="primary" disabled={!subject.trim() || createTicket.isPending} onClick={() => createTicket.mutate()}>
                  {createTicket.isPending ? "Raising…" : "Raise ticket"}
                </Button>
              </DrawerFooter>
            </Drawer>
          </DrawerTrigger>
        }
      />

      <Tabs aria-label="Service desk views">
        <TabList>
          <Tab id="tickets">Tickets</Tab>
          {canManage && <Tab id="categories">Categories</Tab>}
        </TabList>

        <TabPanel id="tickets" className="mt-4">
          <DataTable
            aria-label="Service desk tickets"
            columns={columns}
            rows={tickets.data?.data ?? []}
            rowId={(row) => row.id}
            isLoading={tickets.isLoading}
            error={
              tickets.isError ? (
                <ErrorState
                  title="Unable to load tickets"
                  retry={
                    <Button variant="secondary" size="small" onClick={() => void tickets.refetch()}>
                      Try again
                    </Button>
                  }
                />
              ) : undefined
            }
            empty={<EmptyState icon={RiQuestionAnswerLine} title="No tickets" body="When you need HR, raise a ticket and track it here." />}
            toolbar={
              <div className="flex flex-wrap items-end gap-2">
                <Select label="Status" selectedKey={statusFilter} onSelectionChange={(key) => setStatusFilter(String(key))} className="w-44">
                  <SelectItem id="all">All</SelectItem>
                  <SelectItem id="open">Open</SelectItem>
                  <SelectItem id="in_progress">In progress</SelectItem>
                  <SelectItem id="resolved">Resolved</SelectItem>
                  <SelectItem id="closed">Closed</SelectItem>
                  <SelectItem id="cancelled">Cancelled</SelectItem>
                </Select>
                <Select label="Priority" selectedKey={priorityFilter} onSelectionChange={(key) => setPriorityFilter(String(key))} className="w-40">
                  <SelectItem id="all">All</SelectItem>
                  <SelectItem id="low">Low</SelectItem>
                  <SelectItem id="normal">Normal</SelectItem>
                  <SelectItem id="high">High</SelectItem>
                  <SelectItem id="urgent">Urgent</SelectItem>
                </Select>
              </div>
            }
            onResetFilters={() => {
              setStatusFilter("all");
              setPriorityFilter("all");
            }}
            filtersActive={statusFilter !== "all" || priorityFilter !== "all"}
          />
        </TabPanel>

        {canManage && (
          <TabPanel id="categories" className="mt-4">
            <DataTable
              aria-label="Service desk categories"
              columns={categoryColumns}
              rows={categories.data?.data ?? []}
              rowId={(row) => row.id}
              isLoading={categories.isLoading}
              error={
                categories.isError ? (
                  <ErrorState
                    title="Unable to load categories"
                    retry={
                      <Button variant="secondary" size="small" onClick={() => void categories.refetch()}>
                        Try again
                      </Button>
                    }
                  />
                ) : undefined
              }
              empty={<EmptyState icon={RiQuestionAnswerLine} title="No categories" body="Categories route tickets to the right HR team." />}
              toolbar={
                <div className="flex flex-wrap items-end gap-2">
                  <Input label="Category name" value={categoryName} onChange={setCategoryName} className="w-52" />
                  <Input label="Description (optional)" value={categoryDescription} onChange={setCategoryDescription} className="w-64" />
                  <Button variant="primary" size="small" disabled={!categoryName.trim() || createCategory.isPending} onClick={() => createCategory.mutate()}>
                    Add category
                  </Button>
                </div>
              }
            />
          </TabPanel>
        )}
      </Tabs>

      <DrawerTrigger isOpen={viewId !== null} onOpenChange={(isOpen) => !isOpen && setViewId(null)}>
        <span className="hidden" aria-hidden />
        <Drawer placement="end" size="lg" aria-label="Ticket detail">
          <DrawerHeader
            title={openTicket?.subject ?? "Ticket"}
            description={openTicket ? `${categoryLabel(openTicket.category_id)} · raised ${formatDateTime(openTicket.created_at)}` : undefined}
          />
          <DrawerBody className="flex flex-col gap-4 py-2">
            {ticketDetail.isLoading ? (
              <div className="flex flex-col gap-3" aria-busy="true">
                <Skeleton shape="text" className="w-1/2" />
                <Skeleton shape="text" className="w-2/3" />
                <Skeleton shape="text" className="w-1/3" />
              </div>
            ) : ticketDetail.isError ? (
              <ErrorState
                title="Unable to load this ticket"
                retry={
                  <Button variant="secondary" size="small" onClick={() => void ticketDetail.refetch()}>
                    Try again
                  </Button>
                }
              />
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  {openTicket && <StatusBadge tone={STATUS_TONE[openTicket.status]}>{openTicket.status.replaceAll("_", " ")}</StatusBadge>}
                  {openTicket && <StatusBadge tone={PRIORITY_TONE[openTicket.priority]}>{openTicket.priority}</StatusBadge>}
                  {canManage && openTicket && (
                    <Button
                      variant="secondary"
                      size="xs"
                      disabled={assign.isPending}
                      onClick={() => assign.mutate(openTicket.assignee_user_id === user?.userId ? null : (user?.userId ?? null))}
                    >
                      {openTicket.assignee_user_id === user?.userId ? "Unassign me" : "Assign to me"}
                    </Button>
                  )}
                </div>

                {openTicket?.description && (
                  <p className="whitespace-pre-wrap text-body-2-regular text-text-secondary">{openTicket.description}</p>
                )}

                <div className="flex flex-col gap-2">
                  <p className="text-caption-1-semibold text-text-tertiary">Conversation</p>
                  {ticketComments.length === 0 ? (
                    <p className="text-body-2-regular text-text-secondary">No comments yet.</p>
                  ) : (
                    <ul className="flex flex-col gap-2">
                      {ticketComments.map((item) => (
                        <li
                          key={item.id}
                          className={
                            item.is_internal
                              ? "rounded-xl border border-border-button-default bg-background-tertiary-default p-3"
                              : "rounded-xl border border-separator-border bg-background-secondary-default p-3"
                          }
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-caption-1-semibold text-text-secondary">
                              {item.author_user_id === user?.userId ? "You" : "Participant"}
                              {item.is_internal && " · internal note"}
                            </span>
                            <span className="text-caption-1-regular text-text-tertiary">{formatDateTime(item.created_at)}</span>
                          </div>
                          <p className="mt-1 whitespace-pre-wrap text-body-2-regular text-text-primary">{item.body}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {openTicket && nextActions(openTicket.status, canManage).length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {nextActions(openTicket.status, canManage).map((action) => (
                      <Button
                        key={action.status}
                        variant={action.status === "cancelled" ? "danger" : action.status === "resolved" || action.status === "in_progress" ? "primary" : "secondary"}
                        size="small"
                        disabled={changeStatus.isPending}
                        onClick={() => changeStatus.mutate(action.status)}
                      >
                        {action.label}
                      </Button>
                    ))}
                  </div>
                )}

                <div className="flex flex-col gap-2">
                  <Textarea label="Add a comment" value={comment} onChange={setComment} rows={2} />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {canManage && (
                      <Checkbox isSelected={internalNote} onChange={setInternalNote}>
                        Internal note (hidden from the requester)
                      </Checkbox>
                    )}
                    <Button
                      variant="primary"
                      size="small"
                      disabled={!comment.trim() || addComment.isPending}
                      onClick={() => addComment.mutate()}
                    >
                      {addComment.isPending ? "Sending…" : "Comment"}
                    </Button>
                  </div>
                </div>

                {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
              </>
            )}
          </DrawerBody>
        </Drawer>
      </DrawerTrigger>
    </div>
  );
}

/** Keeps the query params clean: "all" means no filter. */
function useServicekTicketsSafe(statusFilter: string, priorityFilter: string) {
  return useServiceDeskTickets({
    status: statusFilter === "all" ? undefined : statusFilter,
    priority: priorityFilter === "all" ? undefined : priorityFilter,
    page: 1,
    per_page: 100,
  });
}
