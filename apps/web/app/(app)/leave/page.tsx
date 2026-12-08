"use client";

import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { CalendarDate } from "@internationalized/date";
import { RiCalendarCheckLine, RiCheckLine, RiCloseLine, RiInboxLine } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Chip } from "@workspace/ui/components/base/badges/chip";
import { DatePicker } from "@workspace/ui/components/base/date-picker/date-picker";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalTrigger } from "@workspace/ui/components/base/modal/modal";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { Table, TableBody, TableCell, TableColumn, TableHeader, TableRow } from "@workspace/ui/components/base/table/table";
import { Textarea } from "@workspace/ui/components/base/textarea/textarea";

import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-store";
import { useLeaveApplications, useLeaveBalances, useLeaveTypes } from "@/lib/queries";
import type { LeaveApplication } from "@/lib/types";

function statusColor(status: LeaveApplication["status"]) {
  switch (status) {
    case "approved":
      return "lime" as const;
    case "rejected":
      return "rose" as const;
    case "cancelled":
      return "gray" as const;
    default:
      return "yellow" as const;
  }
}

export default function LeavePage() {
  const user = useAuth((state) => state.user);
  const canApprove = user?.permissions.includes("leave.approve") || user?.permissions.includes("*");
  const canApply = user?.permissions.includes("leave.apply") || user?.permissions.includes("*");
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
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to submit leave request"),
  });

  const typeName = (id: string) => types.data?.data.find((t) => t.id === id)?.name ?? "Leave";
  const rows = applications.data?.data ?? [];
  const pending = rows.filter((row) => row.status === "pending");
  const balanceCards = balances.data?.data ?? [];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-title-1-medium text-text-primary">Leave</h1>
          <p className="mt-1 text-body-regular text-text-secondary">
            Balances, requests and approvals with a full decision history.
          </p>
        </div>
        {canApply && (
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
                <Select label="Leave type" selectedKey={typeId || null} onSelectionChange={(key) => setTypeId(key ? String(key) : "")}>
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
        )}
      </div>

      <section className="rounded-3xl border border-border-button-default bg-background-primary-default p-5 shadow-card">
        <h2 className="text-title-3-semibold text-text-primary">My balances</h2>
        <p className="mt-0.5 text-body-2-regular text-text-secondary">
          A balance opens the first time you apply for that leave type.
        </p>
        {balances.isLoading ? (
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-20 rounded-2xl" />)}
          </div>
        ) : balanceCards.length === 0 ? (
          <p className="mt-4 rounded-2xl border border-dashed border-border-button-default px-4 py-6 text-center text-body-2-regular text-text-tertiary">
            No balances yet for {new Date().getFullYear()}.
          </p>
        ) : (
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {balanceCards.map((balance) => (
              <div key={balance.id} className="rounded-2xl border border-separator-border bg-background-secondary-default p-4">
                <p className="truncate text-caption-1-semibold text-text-tertiary">{typeName(balance.leave_type_id)}</p>
                <p className="mt-1 text-title-2-semibold text-text-primary">{Number(balance.balance_days)}</p>
                <p className="text-caption-1-regular text-text-tertiary">days left · {balance.year}</p>
              </div>
            ))}
          </div>
        )}
      </section>

      <Tabs aria-label="Leave views">
        <TabList>
          <Tab id="requests">Requests</Tab>
          {canApprove && <Tab id="approvals" count={pending.length}>Approvals</Tab>}
        </TabList>

        <TabPanel id="requests" className="mt-4">
          <section className="rounded-3xl border border-border-button-default bg-background-primary-default shadow-card">
            {applications.isLoading ? (
              <div className="p-5"><Skeleton shape="text" className="w-2/3" /></div>
            ) : rows.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-6 py-14 text-center">
                <RiCalendarCheckLine className="size-6 text-foreground-icon-tertiary" aria-hidden />
                <p className="text-body-medium text-text-primary">No leave requests yet</p>
                <p className="text-body-2-regular text-text-secondary">Submitted requests appear here with their status.</p>
              </div>
            ) : (
              <Table aria-label="Leave requests">
                <TableHeader>
                  <TableColumn isRowHeader>Dates</TableColumn>
                  <TableColumn>Type</TableColumn>
                  <TableColumn>Days</TableColumn>
                  <TableColumn>Reason</TableColumn>
                  <TableColumn>Status</TableColumn>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow key={row.id} id={row.id}>
                      <TableCell>{row.start_date} → {row.end_date}</TableCell>
                      <TableCell>{typeName(row.leave_type_id)}</TableCell>
                      <TableCell>{Number(row.days)}</TableCell>
                      <TableCell className="max-w-64 truncate">{row.reason}</TableCell>
                      <TableCell><Chip variant="subtle" color={statusColor(row.status)}>{row.status}</Chip></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </section>
        </TabPanel>

        {canApprove && (
          <TabPanel id="approvals" className="mt-4">
            <section className="rounded-3xl border border-border-button-default bg-background-primary-default shadow-card">
              {pending.length === 0 ? (
                <div className="flex flex-col items-center gap-2 px-6 py-14 text-center">
                  <RiInboxLine className="size-6 text-foreground-icon-tertiary" aria-hidden />
                  <p className="text-body-medium text-text-primary">Nothing waiting</p>
                  <p className="text-body-2-regular text-text-secondary">Pending requests in your scope appear here.</p>
                </div>
              ) : (
                <Table aria-label="Pending approvals">
                  <TableHeader>
                    <TableColumn isRowHeader>Dates</TableColumn>
                    <TableColumn>Type</TableColumn>
                    <TableColumn>Days</TableColumn>
                    <TableColumn>Reason</TableColumn>
                    <TableColumn>Decision</TableColumn>
                  </TableHeader>
                  <TableBody>
                    {pending.map((row) => (
                      <TableRow key={row.id} id={row.id}>
                        <TableCell>{row.start_date} → {row.end_date}</TableCell>
                        <TableCell>{typeName(row.leave_type_id)}</TableCell>
                        <TableCell>{Number(row.days)}</TableCell>
                        <TableCell className="max-w-64 truncate">{row.reason}</TableCell>
                        <TableCell>
                          <ReviewAction row={row} onDone={refresh} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </section>
          </TabPanel>
        )}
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
          <Button
            variant="ghost"
            disabled={decide.isPending}
            leadingIcon={RiCloseLine}
            onClick={() => decide.mutate("reject")}
          >
            Reject
          </Button>
          <Button
            variant="primary"
            disabled={decide.isPending}
            leadingIcon={RiCheckLine}
            onClick={() => decide.mutate("approve")}
          >
            {decide.isPending ? "Recording…" : "Approve"}
          </Button>
        </ModalFooter>
      </Modal>
    </ModalTrigger>
  );
}
