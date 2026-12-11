"use client";

import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { CalendarDate } from "@internationalized/date";
import { RiCalendarCheckLine, RiCheckLine, RiCloseLine, RiInboxLine } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { DatePicker } from "@workspace/ui/components/base/date-picker/date-picker";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalTrigger } from "@workspace/ui/components/base/modal/modal";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { Textarea } from "@workspace/ui/components/base/textarea/textarea";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { PermissionGate } from "@workspace/ui/components/patterns/permission-gate";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { PERMISSIONS } from "@workspace/shared/permissions";
import type { LeaveApplication } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { useLeaveApplications, useLeaveBalances, useLeaveTypes } from "@workspace/api-client/hooks";

import { toast } from "@workspace/ui/components/base/toast/toast";
import { useAuth } from "@/stores/auth-store";
import { LeaveAnalytics } from "@/modules/analytics/components/leave-analytics";

const LEAVE_TONE: Record<LeaveApplication["status"], StatusTone> = {
  approved: "success",
  rejected: "danger",
  pending: "warning",
  cancelled: "neutral",
};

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
  const [error, setError] = useState<string | null>(null);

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
  const balanceCards = balances.data?.data ?? [];

  const requestColumns: DataTableColumn<LeaveApplication>[] = [
    { id: "dates", header: "Dates", isRowHeader: true, cell: (row) => `${row.start_date} → ${row.end_date}` },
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
      cell: (row) => <StatusBadge tone={LEAVE_TONE[row.status]}>{row.status}</StatusBadge>,
    },
  ];

  const approvalColumns: DataTableColumn<LeaveApplication>[] = [
    ...requestColumns.filter((column) => column.id !== "status"),
    {
      id: "decision",
      header: "Decision",
      cell: (row) => <ReviewAction row={row} onDone={refresh} />,
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Leave"
        description="Balances, requests and approvals with a full decision history."
        actions={
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.leaveApply}>
            <ModalTrigger isOpen={applyOpen} onOpenChange={setApplyOpen}>
              <Button variant="primary" size="small" leadingIcon={RiCalendarCheckLine}>
                Apply for leave
              </Button>
              <Modal size="sm" aria-label="Apply for leave">
                <ModalHeader
                  title="Apply for leave"
                  description="Working days are counted automatically. Overlapping requests are rejected."
                />
                <ModalBody className="flex flex-col gap-4 py-2">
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
                      <span className="text-body-2-medium text-text-secondary">Start date</span>
                      <DatePicker aria-label="Start date" value={start} onChange={setStart} />
                    </div>
                    <div className="flex flex-col gap-1">
                      <span className="text-body-2-medium text-text-secondary">End date</span>
                      <DatePicker aria-label="End date" value={end} minValue={start ?? undefined} onChange={setEnd} />
                    </div>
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
                </ModalBody>
                <ModalFooter>
                  <Button
                    variant="primary"
                    disabled={!typeId || !start || !end || !reason.trim() || applyLeave.isPending}
                    onClick={() => applyLeave.mutate()}
                  >
                    {applyLeave.isPending ? "Submitting…" : "Submit request"}
                  </Button>
                </ModalFooter>
              </Modal>
            </ModalTrigger>
          </PermissionGate>
        }
      />

      <LeaveAnalytics />

      <SectionCard title="My balances" description="A balance opens the first time you apply for that leave type.">
        <div className="p-5 pt-0">
          {balances.isLoading ? (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-20 rounded-2xl" />)}
            </div>
          ) : balanceCards.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-border-button-default px-4 py-6 text-center text-body-2-regular text-text-tertiary">
              No balances yet for {new Date().getFullYear()}.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {balanceCards.map((balance) => (
                <div key={balance.id} className="rounded-2xl border border-separator-border bg-background-secondary-default p-4">
                  <p className="truncate text-caption-1-semibold text-text-tertiary">{typeName(balance.leave_type_id)}</p>
                  <p className="mt-1 text-title-2-semibold text-text-primary">{Number(balance.balance_days)}</p>
                  <p className="text-caption-1-regular text-text-tertiary">days left · {balance.year}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </SectionCard>

      <Tabs aria-label="Leave views">
        <TabList>
          <Tab id="requests">Requests</Tab>
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.leaveApprove}>
            <Tab id="approvals" count={pending.length}>Approvals</Tab>
          </PermissionGate>
        </TabList>

        <TabPanel id="requests" className="mt-4">
          <DataTable
            aria-label="Leave requests"
            columns={requestColumns}
            rows={rows}
            rowId={(row) => row.id}
            isLoading={applications.isLoading}
            empty={
              <EmptyState
                icon={RiCalendarCheckLine}
                title="No leave requests yet"
                body="Submitted requests appear here with their status."
              />
            }
          />
        </TabPanel>

        <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.leaveApprove}>
          <TabPanel id="approvals" className="mt-4">
            <DataTable
              aria-label="Pending approvals"
              columns={approvalColumns}
              rows={pending}
              rowId={(row) => row.id}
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
    </div>
  );
}

function ReviewAction({ row, onDone }: { row: LeaveApplication; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const key = useRef<string | null>(null);

  const decide = useMutation({
    mutationFn: (decision: "approve" | "reject") => {
      key.current ??= crypto.randomUUID();
      return api.decideLeave(row.id, { decision, comment: comment || undefined }, key.current);
    },
    onSuccess: () => {
      key.current = null;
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
          description={`${row.start_date} → ${row.end_date} · ${Number(row.days)} day(s) · ${row.reason}`}
        />
        <ModalBody className="py-2">
          <Textarea
            label="Comment"
            rows={3}
            value={comment}
            onChange={setComment}
            placeholder="Optional note recorded in the approval history"
          />
          {error && <p role="alert" className="mt-2 text-body-2-medium text-text-error-primary">{error}</p>}
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" disabled={decide.isPending} leadingIcon={RiCloseLine} onClick={() => decide.mutate("reject")}>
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
