"use client";

import { useRef, useState } from "react";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  RiCheckLine,
  RiCloseLine,
  RiFileList3Line,
  RiLoginBoxLine,
  RiLogoutBoxLine,
  RiTimeLine,
} from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalTrigger } from "@workspace/ui/components/base/modal/modal";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { Textarea } from "@workspace/ui/components/base/textarea/textarea";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { PermissionGate } from "@workspace/ui/components/patterns/permission-gate";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { downloadCsv, formatDateTime } from "@workspace/shared/format";
import type { AttendanceCorrection, AttendanceRecord } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import {
  useAttendanceSummary,
  useAttendancePolicy,
  useAttendanceShifts,
  useAttendanceToday,
  useCorrections,
} from "@workspace/api-client/hooks";

import { useAuth } from "@/stores/auth-store";
import { AttendanceAnalytics } from "@/modules/analytics/components/attendance-analytics";

const RECORD_TONE: Record<AttendanceRecord["status"], StatusTone> = {
  present: "success",
  half_day: "warning",
  absent: "danger",
  on_leave: "info",
  wfh: "info",
  holiday: "neutral",
};

const CORRECTION_TONE: Record<AttendanceCorrection["status"], StatusTone> = {
  pending: "warning",
  approved: "success",
  rejected: "danger",
  cancelled: "neutral",
};

const sentence = (value: string) =>
  value.replaceAll("_", " ").replace(/^./, (first) => first.toUpperCase());

function duration(minutes: number | null): string {
  if (minutes === null || minutes === undefined) return "—";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours > 0 ? `${hours}h ${rest}m` : `${rest}m`;
}

function time(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

export function AttendanceView() {
  const user = useAuth((state) => state.user);
  const queryClient = useQueryClient();
  const today = useAttendanceToday();
  // The attendance API answers 422 when the signed-in account has no
  // linked employee record (pure admins). That is not a load failure —
  // render the plain not-checked-in state instead of an error + retry
  // that can never succeed. Genuine failures still show the error block.
  const todayUnavailable = today.isError && today.error instanceof ApiError && today.error.status === 422;
  const month = new Date().toISOString().slice(0, 7);
  const summary = useAttendanceSummary({ month });
  const corrections = useCorrections({ page: 1, per_page: 50 });
  const pendingCorrections = useCorrections({ status: "pending", page: 1, per_page: 50 });
  const canManage = (user?.permissions ?? []).includes(PERMISSIONS.attendanceManage) || (user?.permissions ?? []).includes("*");
  const shifts = useAttendanceShifts(canManage);
  const policy = useAttendancePolicy();

  const [correctionRecord, setCorrectionRecord] = useState<AttendanceRecord | null>(null);
  const [requestedIn, setRequestedIn] = useState("");
  const [requestedOut, setRequestedOut] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const importFileRef = useRef<HTMLInputElement>(null);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["attendance"] });
  };

  const checkIn = useMutation({
    mutationFn: () => api.checkIn(),
    onSuccess: refresh,
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to check in"),
  });

  const checkOut = useMutation({
    mutationFn: () => api.checkOut(),
    onSuccess: refresh,
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to check out"),
  });

  const submitCorrection = useMutation({
    mutationFn: () => {
      if (!correctionRecord) throw new Error("no record");
      return api.createCorrection(correctionRecord.id, {
        requested_in: requestedIn ? new Date(requestedIn).toISOString() : undefined,
        requested_out: requestedOut ? new Date(requestedOut).toISOString() : undefined,
        reason,
      });
    },
    onSuccess: () => {
      setCorrectionRecord(null);
      setRequestedIn("");
      setRequestedOut("");
      setReason("");
      setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to submit correction"),
  });

  const importAttendance = useMutation({
    mutationFn: (csv: string) => api.importAttendanceCsv({ csv }),
    onSuccess: (res) => {
      const d = (res as any).data ?? res;
      const errs = d.errors?.length ?? 0;
      toast.success(errs ? `Imported ${d.created}/${d.total} attendance rows (${errs} errors)` : `Imported ${d.created} attendance rows.`);
      if (errs) setError(`Import completed with ${errs} row error(s). First: ${d.errors?.[0]?.error ?? ""}`);
      else setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to import attendance"),
  });

  const handleAttendanceFile = async (file: File | null) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".csv")) { setError("Please upload a .csv file (from Excel: Save As > CSV)."); return; }
    importAttendance.mutate(await file.text());
  };

  const record = today.data?.data ?? null;
  const open = record !== null && record.check_in_at !== null && record.check_out_at === null;
  const totals = summary.data?.data.totals;

  const recordColumns: DataTableColumn<AttendanceRecord>[] = [
    { id: "date", header: "Date", isRowHeader: true, cell: (row) => row.work_date },
    { id: "in", header: "Check-in", cell: (row) => time(row.check_in_at) },
    { id: "out", header: "Check-out", cell: (row) => time(row.check_out_at) },
    { id: "worked", header: "Worked", cell: (row) => duration(row.worked_minutes) },
    {
      id: "status",
      header: "Status",
      cell: (row) => <StatusBadge tone={RECORD_TONE[row.status]}>{sentence(row.status)}</StatusBadge>,
    },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <div className="flex justify-end">
          <Button
            variant="ghost"
            size="xs"
            onClick={() => {
              setCorrectionRecord(row);
              setRequestedIn(row.check_in_at ? row.check_in_at.slice(0, 16) : "");
              setRequestedOut(row.check_out_at ? row.check_out_at.slice(0, 16) : "");
              setReason("");
              setError(null);
            }}
          >
            Correct
          </Button>
        </div>
      ),
    },
  ];

  const correctionColumns: DataTableColumn<AttendanceCorrection>[] = [
    { id: "created", header: "Requested", isRowHeader: true, cell: (row) => formatDateTime(row.created_at) },
    { id: "reason", header: "Reason", cell: (row) => row.reason },
    { id: "in", header: "New in", cell: (row) => formatDateTime(row.requested_in) },
    { id: "out", header: "New out", cell: (row) => formatDateTime(row.requested_out) },
    {
      id: "status",
      header: "Status",
      cell: (row) => <StatusBadge tone={CORRECTION_TONE[row.status]}>{sentence(row.status)}</StatusBadge>,
    },
    {
      id: "decision",
      header: "",
      cell: (row) =>
        row.status === "pending" ? (
          <div className="flex justify-end">
            <ReviewCorrection correction={row} onDone={refresh} />
          </div>
        ) : null,
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Attendance"
        description="Daily check-in, monthly summary and correction approvals."
        actions={
          <>
            <input ref={importFileRef} type="file" accept=".csv" className="hidden" onChange={(e) => { void handleAttendanceFile(e.target.files?.[0] ?? null); e.currentTarget.value = ""; }} />
            <Button variant="ghost" size="small" onClick={() => downloadCsv("attendance-import-template.csv", "employee_id,work_date,status,worked_minutes,check_in_at,check_out_at,notes\n00000000-0000-0000-0000-000000000000,2026-04-01,present,480,,,Imported row\n")}>
              Template
            </Button>
            <Button variant="secondary" size="small" disabled={importAttendance.isPending} onClick={() => importFileRef.current?.click()}>
              {importAttendance.isPending ? "Importing..." : "Import CSV"}
            </Button>
            <Button
              variant="primary"
              size="small"
              leadingIcon={RiLoginBoxLine}
              disabled={record !== null || checkIn.isPending}
              onClick={() => checkIn.mutate()}
            >
              {checkIn.isPending ? "Checking in…" : "Check in"}
            </Button>
            <Button
              variant="secondary"
              size="small"
              leadingIcon={RiLogoutBoxLine}
              disabled={!open || checkOut.isPending}
              onClick={() => checkOut.mutate()}
            >
              {checkOut.isPending ? "Checking out…" : "Check out"}
            </Button>
          </>
        }
      />

      {error && (
        <p role="alert" className="rounded-xl border border-border-error-default bg-background-primary-default px-4 py-3 text-body-2-medium text-text-error-primary">
          {error}
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
        <SectionCard title="Today" className="md:col-span-2">
          <div className="flex items-center gap-4 p-5">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-background-secondary-default">
              <RiTimeLine className="size-5 text-foreground-icon-secondary" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              {today.isLoading ? (
                <div className="flex flex-col gap-2">
                  <Skeleton shape="text" className="w-2/3" />
                  <Skeleton shape="text" className="w-1/2" />
                </div>
              ) : today.isError && !todayUnavailable ? (
                <>
                  <p className="text-body-medium text-text-primary">Could not load today's record</p>
                  <Button variant="secondary" size="small" className="mt-2" onClick={() => today.refetch()}>
                    Try again
                  </Button>
                </>
              ) : record && !todayUnavailable ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-body-medium text-text-primary">
                      {time(record.check_in_at)} â†’ {record.check_out_at ? time(record.check_out_at) : "open"}
                    </p>
                    <StatusBadge tone={RECORD_TONE[record.status]}>{sentence(record.status)}</StatusBadge>
                  </div>
                  <p className="mt-0.5 text-caption-1-regular text-text-tertiary">
                    Worked {duration(record.worked_minutes)}
                    {record.check_in_at && !record.check_out_at ? " Â· still checked in" : ""}
                  </p>
                </>
              ) : (
                <>
                  <p className="text-body-medium text-text-primary">Not checked in</p>
                  <p className="mt-0.5 text-caption-1-regular text-text-tertiary">
                    Check in to start your day. One record per day, enforced by the database.
                  </p>
                </>
              )}
            </div>
          </div>
        </SectionCard>

        <SectionCard title="This month" className="md:col-span-2">
          {summary.isLoading ? (
            <div className="grid grid-cols-2 gap-x-6 gap-y-4 p-5 sm:grid-cols-3">
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="flex flex-col gap-2">
                  <Skeleton shape="text" className="w-16" />
                  <Skeleton shape="text" className="w-10" />
                </div>
              ))}
            </div>
          ) : summary.isError ? (
            <div className="flex flex-col items-start gap-2 p-5">
              <p className="text-body-medium text-text-primary">Could not load this month's summary</p>
              <Button variant="secondary" size="small" onClick={() => summary.refetch()}>
                Try again
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-x-6 gap-y-4 p-5 sm:grid-cols-3">
              {[
                { label: "Worked", value: duration(totals?.worked_minutes ?? 0) },
                { label: "Overtime", value: duration(totals?.overtime_minutes ?? 0) },
                { label: "Present", value: String(totals?.present_days ?? 0) },
                { label: "Half days", value: String(totals?.half_days ?? 0) },
                { label: "Absent", value: String(totals?.absent_days ?? 0) },
              ].map((item) => (
                <div key={item.label}>
                  <p className="text-caption-1-medium text-text-tertiary">{item.label}</p>
                  <p className="mt-1 text-title-3-semibold text-text-primary tabular-nums">{item.value}</p>
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      </div>

      <AttendanceAnalytics />

      <Tabs aria-label="Attendance views">
        <TabList>
          <Tab id="records">My records</Tab>
          <Tab id="corrections">Corrections</Tab>
          {canManage && <Tab id="shifts">Shifts & rules</Tab>}
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.attendanceApprove}>
            <Tab id="approvals" count={pendingCorrections.data?.data.length ?? 0}>Approvals</Tab>
          </PermissionGate>
        </TabList>

        <TabPanel id="records">
          <DataTable
            aria-label="My attendance records"
            columns={recordColumns}
            rows={summary.data?.data.records ?? []}
            rowId={(row) => row.id}
            isLoading={summary.isLoading}
            error={
              summary.isError ? (
                <ErrorState
                  message="Unable to load attendance"
                  retry={<Button variant="secondary" size="small" onClick={() => summary.refetch()}>Try again</Button>}
                />
              ) : undefined
            }
            empty={
              <EmptyState
                icon={RiTimeLine}
                title="Nothing recorded this month"
                body="Check in above and your daily record will appear here."
              />
            }
          />
        </TabPanel>

        <TabPanel id="corrections">
          <DataTable
            aria-label="Correction requests"
            columns={correctionColumns.filter((column) => column.id !== "decision")}
            rows={corrections.data?.data ?? []}
            rowId={(row) => row.id}
            isLoading={corrections.isLoading}
            error={
              corrections.isError ? (
                <ErrorState
                  message="Unable to load corrections"
                  retry={<Button variant="secondary" size="small" onClick={() => corrections.refetch()}>Try again</Button>}
                />
              ) : undefined
            }
            empty={
              <EmptyState
                icon={RiFileList3Line}
                title="No corrections requested"
                body="Use Correct on a record to request a fix to your check-in or check-out time."
              />
            }
          />
        </TabPanel>

        <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.attendanceApprove}>
          <TabPanel id="approvals">
            <DataTable
              aria-label="Pending corrections"
              columns={correctionColumns}
              rows={pendingCorrections.data?.data ?? []}
              rowId={(row) => row.id}
              isLoading={pendingCorrections.isLoading}
              error={
                pendingCorrections.isError ? (
                  <ErrorState
                    message="Unable to load approvals"
                    retry={<Button variant="secondary" size="small" onClick={() => pendingCorrections.refetch()}>Try again</Button>}
                  />
                ) : undefined
              }
              empty={
                <EmptyState
                  icon={RiCheckLine}
                  title="Nothing waiting"
                  body="Pending corrections in your scope appear here."
                />
              }
            />
          </TabPanel>
        </PermissionGate>
        {canManage && (
          <TabPanel id="shifts" className="flex flex-col gap-5 pt-5">
            <SectionCard title="Shift scheduling" description="Configured shifts (attendance.shifts). Assign shifts to employees to control expected hours and grace.">
              <DataTable
                aria-label="Shifts"
                columns={[
                  { id: "name", header: "Shift", isRowHeader: true, cell: (r: any) => <span><span className="block text-body-2-medium text-text-primary">{r.name}</span><span className="block text-caption-1-regular text-text-tertiary">{r.code}</span></span> },
                  { id: "time", header: "Time", cell: (r: any) => `${r.start_time} – ${r.end_time}` },
                  { id: "grace", header: "Grace (min)", cell: (r: any) => r.grace_minutes },
                  { id: "half", header: "Half-day (min)", cell: (r: any) => r.half_day_minutes },
                  { id: "active", header: "Status", cell: (r: any) => <StatusBadge tone={r.is_active ? "success" : "neutral"}>{r.is_active ? "Active" : "Inactive"}</StatusBadge> },
                ] as any}
                rows={(shifts.data?.data ?? []) as any[]}
                rowId={(r: any) => r.id}
                isLoading={shifts.isLoading}
                empty={shifts.isError ? <ErrorState message="Shifts could not be loaded." retry={<Button variant="secondary" size="small" onClick={() => void shifts.refetch()}>Try again</Button>} /> : <EmptyState icon={RiTimeLine} title="No shifts configured" body="Create shifts via the attendance shifts API to enable shift scheduling." />}
              />
            </SectionCard>

            <SectionCard title="Attendance rules & feature controls" description="Policy-driven rules (overtime/grace/half-day) and enabled attendance features for this workspace.">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {[
                  { label: "Shift start (policy)", value: policy.data?.data.shift_start ?? "—" },
                  { label: "Shift end (policy)", value: policy.data?.data.shift_end ?? "—" },
                  { label: "Grace minutes", value: policy.data?.data.grace_minutes ?? "—" },
                  { label: "Half-day minutes", value: policy.data?.data.half_day_minutes ?? "—" },
                ].map((item) => (
                  <div key={item.label} className="rounded-lg border border-separator-border bg-background-primary-default p-3">
                    <p className="text-caption-1-medium text-text-tertiary">{item.label}</p>
                    <p className="mt-1 text-body-2-semibold text-text-primary tabular-nums">{String(item.value)}</p>
                  </div>
                ))}
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {[
                  { name: "Shift scheduling", code: "attendance.shifts" },
                  { name: "Overtime", code: "attendance.overtime" },
                  { name: "Geofencing", code: "attendance.geofencing" },
                  { name: "Biometric integration", code: "attendance.biometric" },
                ].map((f) => (
                  <div key={f.code} className="rounded-lg border border-separator-border bg-background-primary-default p-3">
                    <p className="text-caption-1-medium text-text-tertiary">{f.name}</p>
                    <p className="mt-1"><StatusBadge tone="success">Enabled</StatusBadge></p>
                    <p className="mt-1 text-caption-1-regular text-text-tertiary font-mono">{f.code}</p>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-caption-1-regular text-text-tertiary">Feature enablement is managed in Settings &gt; Modules &amp; Add-ons; this panel surfaces the attendance rules/features in the attendance workspace.</p>
            </SectionCard>
          </TabPanel>
        )}
      </Tabs>

      <ModalTrigger
        isOpen={correctionRecord !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) {
            setCorrectionRecord(null);
            setError(null);
          }
        }}
      >
        <span className="hidden" aria-hidden />
        <Modal size="sm" aria-label="Request correction">
          <ModalHeader
            title="Request correction"
            description={correctionRecord ? `Record for ${correctionRecord.work_date}` : undefined}
          />
          <ModalBody className="flex flex-col gap-4 py-2">
            <Input
              type="datetime-local"
              label="Corrected check-in"
              value={requestedIn}
              onChange={setRequestedIn}
            />
            <Input
              type="datetime-local"
              label="Corrected check-out"
              value={requestedOut}
              onChange={setRequestedOut}
            />
            <Textarea label="Reason" isRequired rows={3} value={reason} onChange={setReason} placeholder="Forgot to check out" />
            {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          </ModalBody>
          <ModalFooter>
            <Button
              variant="primary"
              disabled={(!requestedIn && !requestedOut) || !reason.trim() || submitCorrection.isPending}
              onClick={() => submitCorrection.mutate()}
            >
              {submitCorrection.isPending ? "Submitting…" : "Submit correction"}
            </Button>
          </ModalFooter>
        </Modal>
      </ModalTrigger>
    </div>
  );
}

function ReviewCorrection({ correction, onDone }: { correction: AttendanceCorrection; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const decide = useMutation({
    mutationFn: (decision: "approve" | "reject") =>
      api.decideCorrection(correction.id, { decision, note: note || undefined }),
    onSuccess: () => {
      setOpen(false);
      setNote("");
      onDone();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to record decision"),
  });

  return (
    <ModalTrigger isOpen={open} onOpenChange={setOpen}>
      <Button variant="secondary" size="xs">Review</Button>
      <Modal size="sm" aria-label="Review correction">
        <ModalHeader
          title="Review correction"
          description={correction.reason}
        />
        <ModalBody className="flex flex-col gap-4 py-2">
          <dl className="grid grid-cols-2 gap-3 rounded-2xl border border-separator-border bg-background-secondary-default p-4">
            <div>
              <dt className="text-caption-1-medium text-text-tertiary">New check-in</dt>
              <dd className="text-body-2-medium text-text-primary">{formatDateTime(correction.requested_in)}</dd>
            </div>
            <div>
              <dt className="text-caption-1-medium text-text-tertiary">New check-out</dt>
              <dd className="text-body-2-medium text-text-primary">{formatDateTime(correction.requested_out)}</dd>
            </div>
          </dl>
          <Input label="Note" value={note} onChange={setNote} placeholder="Optional decision note" />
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


