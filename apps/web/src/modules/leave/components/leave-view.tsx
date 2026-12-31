"use client";

import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { CalendarDate } from "@internationalized/date";
import { RiCalendarCheckLine, RiCheckLine, RiCloseLine, RiInboxLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { DatePicker } from "@workspace/ui/components/base/date-picker/date-picker";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalTrigger } from "@workspace/ui/components/base/modal/modal";
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader, DrawerTrigger } from "@workspace/ui/components/base/drawer/drawer";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { Switch } from "@workspace/ui/components/base/switch/switch";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { Textarea } from "@workspace/ui/components/base/textarea/textarea";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { PermissionGate } from "@workspace/ui/components/patterns/permission-gate";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { PERMISSIONS } from "@workspace/shared/permissions";
import type { LeaveApplication } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { useEmployees, useLeaveApplications, useLeaveBalances, useLeaveDelegations, useLeaveTypes } from "@workspace/api-client/hooks";

import { toast } from "@workspace/ui/components/base/toast/toast";
import { useAuth } from "@/stores/auth-store";
import { LeaveAnalytics } from "@/modules/analytics/components/leave-analytics";

const LEAVE_TONE: Record<LeaveApplication["status"], StatusTone> = {
  approved: "success",
  rejected: "danger",
  pending: "warning",
  cancelled: "neutral",
};

const sentence = (value: string) =>
  value.replaceAll("_", " ").replace(/^./, (first) => first.toUpperCase());

export function LeaveView() {
  const user = useAuth((state) => state.user);
  const queryClient = useQueryClient();

  const types = useLeaveTypes();
  const balances = useLeaveBalances({ year: new Date().getFullYear() });
  const applications = useLeaveApplications({ page: 1, per_page: 100 });

  const [applyOpen, setApplyOpen] = useState(false);
  const [typeId, setTypeId] = useState("");
  const [start, setStart] = useState<CalendarDate | null>(null);
  const [end, setEnd] = useState<CalendarDate | null>(null);
  const [reason, setReason] = useState("");
  const [halfDay, setHalfDay] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("all");

  // Idempotency keys survive retries but are discarded after success, so a
  // double click or network retry can never create a duplicate request.
  const applyKey = useRef<string | null>(null);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["leave-applications"] });
    queryClient.invalidateQueries({ queryKey: ["leave-balances"] });
  };

  const applyLeave = useMutation({
    mutationFn: () => {
      applyKey.current ??= crypto.randomUUID();
      return api.applyLeave(
        {
          leave_type_id: typeId,
          start_date: start?.toString() ?? "",
          end_date: end?.toString() ?? "",
          reason,
          half_day: halfDay || undefined,
        },
        applyKey.current,
      );
    },
    onSuccess: () => {
      applyKey.current = null;
      setTypeId("");
      setStart(null);
      setEnd(null);
      setReason("");
      setHalfDay(false);
      setError(null);
      setApplyOpen(false);
      toast.success("Leave request submitted successfully.");
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to submit leave request"),
  });

  const typeName = (id: string) => types.data?.data.find((t) => t.id === id)?.name ?? "Leave";
  const rows = applications.data?.data ?? [];
  const pending = rows.filter((row) => row.status === "pending");
  const filteredRows = statusFilter === "all" ? rows : rows.filter((row) => row.status === statusFilter);
  const balanceCards = balances.data?.data ?? [];

  const requestColumns: DataTableColumn<LeaveApplication>[] = [
    {
      id: "dates",
      header: "Dates",
      isRowHeader: true,
      cell: (row) => (
        <span className="whitespace-nowrap">{row.start_date} → {row.end_date}</span>
      ),
    },
    { id: "type", header: "Type", cell: (row) => typeName(row.leave_type_id) },
    { id: "days", header: "Days", cell: (row) => Number(row.days) },
    {
      id: "reason",
      header: "Reason",
      className: "max-w-64",
      cell: (row) => <span className="block truncate">{row.reason}</span>,
    },
    {
      id: "status",
      header: "Status",
      cell: (row) => <StatusBadge tone={LEAVE_TONE[row.status]}>{sentence(row.status)}</StatusBadge>,
    },
  ];

  const approvalColumns: DataTableColumn<LeaveApplication>[] = [
    ...requestColumns.filter((column) => column.id !== "status"),
    {
      id: "decision",
      header: "",
      cell: (row) => (
        <div className="flex justify-end">
          <ReviewAction row={row} onDone={refresh} />
        </div>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Leave"
        description="Balances, requests and approvals with a full decision history."
        actions={
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.leaveApply}>
            <DrawerTrigger isOpen={applyOpen} onOpenChange={setApplyOpen}>
              <Button variant="primary" size="small" leadingIcon={RiCalendarCheckLine}>
                Apply for leave
              </Button>
              <Drawer placement="end" size="md" aria-label="Apply for leave">
                <DrawerHeader
                  title="Apply for leave"
                  description="Working days are counted automatically. Overlapping requests are rejected."
                />
                <DrawerBody className="flex flex-col gap-4 py-2">
                  <Select
                    label="Leave type"
                    selectedKey={typeId || null}
                    onSelectionChange={(key) => setTypeId(key ? String(key) : "")}
                  >
                    {(types.data?.data ?? []).map((type) => (
                      <SelectItem key={type.id} id={type.id}>{type.name}</SelectItem>
                    ))}
                  </Select>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1">
                      <span className="text-body-medium text-text-primary">Start date</span>
                      <DatePicker aria-label="Start date" value={start} onChange={setStart} maxValue={end ?? undefined} />
                    </div>
                    <div className="flex flex-col gap-1">
                      <span className="text-body-medium text-text-primary">End date</span>
                      <DatePicker aria-label="End date" value={end} minValue={start ?? undefined} onChange={setEnd} />
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-body-2-medium text-text-secondary">Half day</p>
                      <p className="text-caption-1-regular text-text-tertiary">
                        Only for a single day; counts 0.5 working day.
                      </p>
                    </div>
                    <Switch
                      size="sm"
                      aria-label="Half day"
                      isSelected={halfDay}
                      isDisabled={!start || !end || start.toString() !== end.toString()}
                      onChange={setHalfDay}
                    />
                  </div>
                  <Textarea
                    label="Reason"
                    isRequired
                    rows={3}
                    value={reason}
                    onChange={setReason}
                    placeholder="Briefly explain the request"
                  />
                  {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
                </DrawerBody>
                <DrawerFooter>
                  <Button
                    variant="primary"
                    disabled={
                      !typeId ||
                      !start ||
                      !end ||
                      !reason.trim() ||
                      (halfDay && start.toString() !== end.toString()) ||
                      applyLeave.isPending
                    }
                    onClick={() => applyLeave.mutate()}
                  >
                    {applyLeave.isPending ? "Submitting..." : "Submit request"}
                  </Button>
                </DrawerFooter>
              </Drawer>
            </DrawerTrigger>
          </PermissionGate>
        }
      />

      <SectionCard title="My balances" description="A balance opens the first time you apply for that leave type.">
        <div className="p-5 pt-4">
          {balances.isLoading ? (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-20 rounded-2xl" />)}
            </div>
          ) : balances.isError ? (
            <ErrorState
              message="Unable to load leave balances"
              retry={<Button variant="secondary" size="small" onClick={() => balances.refetch()}>Try again</Button>}
            />
          ) : balanceCards.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-border-button-default px-4 py-6 text-center text-body-2-regular text-text-tertiary">
              No balances yet for {new Date().getFullYear()}.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {balanceCards.map((balance) => (
                <div key={balance.id} className="rounded-2xl border border-separator-border bg-background-secondary-default p-4">
                  <p className="truncate text-caption-1-medium text-text-tertiary">{typeName(balance.leave_type_id)}</p>
                  <p className="mt-1 text-title-2-semibold text-text-primary tabular-nums">
                    {Number(balance.balance_days)}
                    <span className="ms-1 text-caption-1-regular text-text-tertiary">days left</span>
                  </p>
                  <p className="text-caption-1-regular text-text-tertiary">{balance.year}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </SectionCard>

      <LeaveAnalytics />

      <Tabs aria-label="Leave views">
        <TabList>
          <Tab id="requests">Requests</Tab>
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.leaveApprove}>
            <Tab id="approvals" count={pending.length}>Approvals</Tab>
          </PermissionGate>
        </TabList>

        <TabPanel id="requests">
          <DataTable
            aria-label="Leave requests"
            columns={requestColumns}
            rows={filteredRows}
            rowId={(row) => row.id}
            isLoading={applications.isLoading}
            error={
              applications.isError ? (
                <ErrorState
                  message="Unable to load leave requests"
                  retry={<Button variant="secondary" size="small" onClick={() => applications.refetch()}>Try again</Button>}
                />
              ) : undefined
            }
            empty={
              <EmptyState
                icon={RiCalendarCheckLine}
                title={statusFilter === "all" ? "No leave requests yet" : "No requests with this status"}
                body={
                  statusFilter === "all"
                    ? "Apply for leave and the request appears here with its status."
                    : "Clear the filter to see every request."
                }
              />
            }
            toolbar={
              <Select aria-label="Filter by status" className="w-44" selectedKey={statusFilter} onSelectionChange={(key) => setStatusFilter(String(key))}>
                <SelectItem id="all">All statuses</SelectItem>
                <SelectItem id="pending">Pending</SelectItem>
                <SelectItem id="approved">Approved</SelectItem>
                <SelectItem id="rejected">Rejected</SelectItem>
                <SelectItem id="cancelled">Cancelled</SelectItem>
              </Select>
            }
            onResetFilters={() => setStatusFilter("all")}
            filtersActive={statusFilter !== "all"}
          />
        </TabPanel>

        <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.leaveApprove}>
          <TabPanel id="approvals">
            <DataTable
              aria-label="Pending approvals"
              columns={approvalColumns}
              rows={pending}
              rowId={(row) => row.id}
              isLoading={applications.isLoading}
              error={
                applications.isError ? (
                  <ErrorState
                    message="Unable to load approvals"
                    retry={<Button variant="secondary" size="small" onClick={() => applications.refetch()}>Try again</Button>}
                  />
                ) : undefined
              }
              empty={
                <EmptyState
                  icon={RiInboxLine}
                  title="Nothing waiting"
                  body="Pending requests in your scope appear here."
                />
              }
            />
          </TabPanel>
        </PermissionGate>
      </Tabs>

      <LeaveDelegationsPanel />
    </div>
  );
}

function LeaveDelegationsPanel() {
  const user = useAuth((state) => state.user);
  const permissions = user?.permissions ?? [];
  const canApprove = permissions.includes(PERMISSIONS.leaveApprove) || permissions.includes("*");
  const queryClient = useQueryClient();
  const delegations = useLeaveDelegations();
  const employees = useEmployees({ page: 1, per_page: 100 });
  const [delegateId, setDelegateId] = useState("");
  const [startsOn, setStartsOn] = useState("");
  const [endsOn, setEndsOn] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () =>
      api.createLeaveDelegation({ delegate_user_id: delegateId, starts_on: startsOn, ends_on: endsOn, reason: reason || undefined }),
    onSuccess: () => {
      setDelegateId(""); setStartsOn(""); setEndsOn(""); setReason(""); setError(null);
      toast.success("Delegation created.");
      void queryClient.invalidateQueries({ queryKey: ["leave", "delegations"] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create delegation"),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.deleteLeaveDelegation(id),
    onSuccess: () => {
      setError(null);
      toast.success("Delegation revoked.");
      void queryClient.invalidateQueries({ queryKey: ["leave", "delegations"] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to revoke delegation"),
  });

  if (!canApprove) return null;
  const rows = delegations.data?.data ?? [];
  const mine = rows.filter((d) => d.delegate_user_id !== user?.userId);
  const employeeList = employees.data?.data ?? [];
  const nameForUser = (userId: string) => {
    const employee = employeeList.find((row) => row.user_id === userId);
    return employee ? `${employee.first_name} ${employee.last_name}` : userId.slice(0, 8);
  };

  return (
    <SectionCard title="Approval delegation" description="Hand your leave approvals to a delegate for a fixed window (e.g. while you are away).">
      <div className="flex flex-col gap-4 p-5 pt-4">
        <div className="grid gap-3 md:grid-cols-4">
          <Select label="Delegate" selectedKey={delegateId || "none"} onSelectionChange={(key) => setDelegateId(String(key) === "none" ? "" : String(key))}>
            <SelectItem id="none">Select employee</SelectItem>
            {employeeList
              .filter((employee) => employee.user_id && employee.user_id !== user?.userId)
              .map((employee) => (
                <SelectItem key={employee.id} id={employee.user_id as string}>
                  {employee.first_name} {employee.last_name}
                </SelectItem>
              ))}
          </Select>
          <Input label="From" type="date" value={startsOn} onChange={setStartsOn} />
          <Input label="To" type="date" value={endsOn} onChange={setEndsOn} />
          <Input label="Reason (optional)" value={reason} onChange={setReason} />
        </div>
        <div>
          <Button
            variant="primary"
            size="small"
            disabled={!delegateId || !startsOn || !endsOn || create.isPending}
            onClick={() => create.mutate()}
          >
            {create.isPending ? "Creating…" : "Delegate approvals"}
          </Button>
        </div>
        {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
        {mine.length === 0 ? (
          <p className="text-body-2-regular text-text-secondary">No delegations. Approvals you delegate will appear here.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {mine.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-button-default p-3">
                <span className="min-w-0 text-body-2-regular text-text-primary">
                  <span className="text-body-2-medium">{nameForUser(d.delegate_user_id)}</span>
                  {" · "}{d.starts_on} → {d.ends_on}
                  {d.reason ? <span className="text-text-tertiary"> · {d.reason}</span> : null}
                </span>
                <Button
                  variant="danger"
                  size="xs"
                  disabled={remove.isPending}
                  onClick={() => {
                    if (window.confirm(`Revoke approval delegation for ${nameForUser(d.delegate_user_id)}?`)) remove.mutate(d.id);
                  }}
                >
                  Revoke
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </SectionCard>
  );
}

function ReviewAction({ row, onDone }: { row: LeaveApplication; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  // One key per decision: reusing a key across Reject and Approve replays the
  // first cached outcome and records the wrong decision.
  const keys = useRef<Record<"approve" | "reject", string>>({ approve: "", reject: "" });

  const decide = useMutation({
    mutationFn: (decision: "approve" | "reject") => {
      keys.current[decision] ||= crypto.randomUUID();
      return api.decideLeave(row.id, { decision, comment: comment || undefined }, keys.current[decision]);
    },
    onSuccess: () => {
      keys.current = { approve: "", reject: "" };
      setOpen(false);
      setComment("");
      toast.success("Leave decision recorded successfully.");
      onDone();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to record decision"),
  });

  return (
    <ModalTrigger isOpen={open} onOpenChange={setOpen}>
      <Button variant="secondary" size="xs">Review</Button>
      <Modal size="sm" aria-label="Review leave request">
        <ModalHeader
          title="Review leave request"
          description={`${row.start_date} → ${row.end_date} · ${Number(row.days)} day(s)`}
        />
        <ModalBody className="flex flex-col gap-4 py-2">
          <p className="rounded-2xl border border-separator-border bg-background-secondary-default p-4 text-body-2-regular text-text-secondary">
            {row.reason}
          </p>
          <Textarea
            label="Comment"
            rows={3}
            value={comment}
            onChange={setComment}
            placeholder="Optional note recorded in the approval history"
          />
          {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
        </ModalBody>
        <ModalFooter>
          <Button variant="danger" disabled={decide.isPending} leadingIcon={RiCloseLine} onClick={() => decide.mutate("reject")}>
            Reject
          </Button>
          <Button variant="primary" disabled={decide.isPending} leadingIcon={RiCheckLine} onClick={() => decide.mutate("approve")}>
            {decide.isPending ? "Recording…" : "Approve"}
          </Button>
        </ModalFooter>
      </Modal>
    </ModalTrigger>
  );
}
