"use client";

import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiFlightTakeoffLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Textarea } from "@workspace/ui/components/base/textarea/textarea";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalTrigger } from "@workspace/ui/components/base/modal/modal";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { formatDateTime } from "@workspace/shared/format";
import type { TravelRequestRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { useEmployees, useTravelRequests } from "@workspace/api-client/hooks";

import { useAuth } from "@/stores/auth-store";

const STATUS_TONE: Record<TravelRequestRow["status"], StatusTone> = {
  draft: "neutral",
  submitted: "warning",
  approved: "info",
  rejected: "danger",
  completed: "success",
  cancelled: "neutral",
};

/** Client mirror of the server state machine. The server still decides. */
function nextActions(row: TravelRequestRow, canApprove: boolean): { status: string; label: string; needsCost?: boolean }[] {
  switch (row.status) {
    case "draft":
      return [{ status: "submitted", label: "Submit" }];
    case "submitted":
      return canApprove
        ? [
            { status: "approved", label: "Approve" },
            { status: "rejected", label: "Reject" },
          ]
        : [{ status: "cancelled", label: "Cancel" }];
    case "approved":
      return [{ status: "completed", label: "Complete", needsCost: true }];
    default:
      return [];
  }
}

export function TravelView() {
  const user = useAuth((state) => state.user);
  const permissions = user?.permissions ?? [];
  const canApprove = permissions.includes(PERMISSIONS.expenseApprove) || permissions.includes("*");
  const queryClient = useQueryClient();

  const [statusFilter, setStatusFilter] = useState("all");
  const travel = useTravelRequests(statusFilter === "all" ? { page: 1, per_page: 100 } : { status: statusFilter, page: 1, per_page: 100 });
  const employees = useEmployees({ page: 1, per_page: 100 });
  const employeeName = useMemo(
    () => new Map((employees.data?.data ?? []).map((e) => [e.id, `${e.first_name} ${e.last_name}`])),
    [employees.data],
  );

  const [error, setError] = useState<string | null>(null);
  const [purpose, setPurpose] = useState("");
  const [destination, setDestination] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [estimated, setEstimated] = useState("");
  const [acting, setActing] = useState<{ row: TravelRequestRow; status: string; needsCost?: boolean } | null>(null);
  const [note, setNote] = useState("");
  const [actualCost, setActualCost] = useState("");

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["expenses", "travel"] });
  const fail = (err: unknown, fallback: string) => setError(err instanceof ApiError ? err.message : fallback);

  const create = useMutation({
    mutationFn: () =>
      api.createTravelRequest({
        purpose,
        destination,
        travel_start: start,
        travel_end: end,
        estimated_cost: estimated,
      }),
    onSuccess: () => {
      setPurpose(""); setDestination(""); setStart(""); setEnd(""); setEstimated(""); setError(null);
      toast.success("Travel request created.");
      refresh();
    },
    onError: (err) => fail(err, "Unable to create travel request"),
  });

  const act = useMutation({
    mutationFn: () =>
      api.setTravelStatus(acting?.row.id as string, {
        status: acting?.status as string,
        decision_note: note || undefined,
        actual_cost: acting?.needsCost ? actualCost : undefined,
      }),
    onSuccess: () => {
      setActing(null); setNote(""); setActualCost(""); setError(null);
      toast.success("Travel request updated.");
      refresh();
    },
    onError: (err) => fail(err, "Unable to update travel request"),
  });

  const columns: DataTableColumn<TravelRequestRow>[] = [
    { id: "purpose", header: "Purpose", isRowHeader: true, cell: (row) => row.purpose },
    { id: "destination", header: "Destination", cell: (row) => row.destination },
    {
      id: "employee",
      header: "Traveler",
      cell: (row) => employeeName.get(row.employee_id) ?? row.employee_id.slice(0, 8),
    },
    { id: "period", header: "Dates", cell: (row) => `${row.travel_start} → ${row.travel_end}` },
    {
      id: "cost",
      header: "Estimated → actual",
      cell: (row) => `${row.currency} ${row.estimated_cost}${row.actual_cost ? ` → ${row.actual_cost}` : ""}`,
    },
    {
      id: "status",
      header: "Status",
      cell: (row) => <StatusBadge tone={STATUS_TONE[row.status]}>{row.status}</StatusBadge>,
    },
    { id: "created", header: "Requested", cell: (row) => formatDateTime(row.created_at) },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <div className="flex gap-1">
          {nextActions(row, canApprove).map((action) => (
            <Button
              key={action.status}
              variant={action.status === "rejected" || action.status === "cancelled" ? "danger" : action.status === "approved" ? "primary" : "ghost"}
              size="xs"
              onClick={() => { setActing({ row, status: action.status, needsCost: action.needsCost }); setNote(""); setActualCost(""); }}
            >
              {action.label}
            </Button>
          ))}
        </div>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Travel"
        description="Business travel requests with manager approval and actual-cost closure."
        actions={
          <ModalTrigger>
            <Button variant="primary" size="small" leadingIcon={RiAddLine}>New trip</Button>
            <Modal size="md" aria-label="New travel request">
              <ModalHeader title="New travel request" description="Starts as draft; submit it for your manager's approval." />
              <ModalBody className="flex flex-col gap-4 py-2">
                <Input label="Purpose" value={purpose} onChange={setPurpose} placeholder="Client workshop" />
                <Input label="Destination" value={destination} onChange={setDestination} placeholder="Bengaluru" />
                <div className="grid grid-cols-2 gap-3">
                  <Input label="Start date" value={start} onChange={setStart} placeholder="2026-12-20" />
                  <Input label="End date" value={end} onChange={setEnd} placeholder="2026-12-22" />
                </div>
                <Input label="Estimated cost" value={estimated} onChange={setEstimated} inputMode="decimal" placeholder="20000.00" />
                {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
              </ModalBody>
              <ModalFooter>
                <Button
                  variant="primary"
                  disabled={!purpose.trim() || !destination.trim() || !start || !end || !estimated || create.isPending}
                  onClick={() => create.mutate()}
                >
                  {create.isPending ? "Creating…" : "Create request"}
                </Button>
              </ModalFooter>
            </Modal>
          </ModalTrigger>
        }
      />
      {error && !acting && (
        <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>
      )}

      <DataTable
        aria-label="Travel requests"
        columns={columns}
        rows={travel.data?.data ?? []}
        rowId={(row) => row.id}
        isLoading={travel.isLoading}
        empty={<EmptyState icon={RiFlightTakeoffLine} title="No travel requests" body="Plan a business trip and get it approved before you go." />}
        toolbar={
          <Select label="Status" selectedKey={statusFilter} onSelectionChange={(key) => setStatusFilter(String(key))} className="w-44">
            <SelectItem id="all">All</SelectItem>
            <SelectItem id="draft">Draft</SelectItem>
            <SelectItem id="submitted">Submitted</SelectItem>
            <SelectItem id="approved">Approved</SelectItem>
            <SelectItem id="rejected">Rejected</SelectItem>
            <SelectItem id="completed">Completed</SelectItem>
            <SelectItem id="cancelled">Cancelled</SelectItem>
          </Select>
        }
        onResetFilters={() => setStatusFilter("all")}
        filtersActive={statusFilter !== "all"}
      />

      {acting && (
        <Modal size="md" aria-label="Update travel request" isOpen onOpenChange={(open) => !open && setActing(null)}>
          <ModalHeader
            title={`${acting.status === "completed" ? "Complete" : acting.status} trip`}
            description={`${acting.row.purpose} → ${acting.row.destination}`}
          />
          <ModalBody className="flex flex-col gap-4 py-2">
            {acting.needsCost && (
              <Input label="Actual cost" value={actualCost} onChange={setActualCost} inputMode="decimal" placeholder="18500.00" />
            )}
            <Textarea label={acting.status === "rejected" ? "Reason" : "Note (optional)"} value={note} onChange={setNote} rows={3} />
            {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" size="small" onClick={() => setActing(null)}>Cancel</Button>
            <Button variant="primary" size="small" disabled={(acting.needsCost ? !actualCost : false) || act.isPending} onClick={() => act.mutate()}>
              {act.isPending ? "Saving…" : "Confirm"}
            </Button>
          </ModalFooter>
        </Modal>
      )}
    </div>
  );
}
