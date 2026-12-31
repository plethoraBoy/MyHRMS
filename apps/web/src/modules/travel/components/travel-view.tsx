"use client";

import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { CalendarDate } from "@internationalized/date";
import { RiAddLine, RiFlightTakeoffLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { DatePicker } from "@workspace/ui/components/base/date-picker/date-picker";
import { Input } from "@workspace/ui/components/base/input/input";
import { Textarea } from "@workspace/ui/components/base/textarea/textarea";
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader, DrawerTrigger } from "@workspace/ui/components/base/drawer/drawer";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SearchField } from "@workspace/ui/components/base/search-field/search-field";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { formatDate, formatDateTime } from "@workspace/shared/format";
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

/** "pending_approval" → "Pending approval" for status chips and selects. */
const sentence = (value: string) =>
  value.replaceAll("_", " ").replace(/^./, (first) => first.toUpperCase());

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
  const [search, setSearch] = useState("");
  const travel = useTravelRequests(statusFilter === "all" ? { page: 1, per_page: 100 } : { status: statusFilter, page: 1, per_page: 100 });
  const employees = useEmployees({ page: 1, per_page: 100 });
  const employeeName = useMemo(
    () => new Map((employees.data?.data ?? []).map((e) => [e.id, `${e.first_name} ${e.last_name}`])),
    [employees.data],
  );

  const [error, setError] = useState<string | null>(null);
  const [purpose, setPurpose] = useState("");
  const [destination, setDestination] = useState("");
  const [start, setStart] = useState<CalendarDate | null>(null);
  const [end, setEnd] = useState<CalendarDate | null>(null);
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
        travel_start: start?.toString() ?? "",
        travel_end: end?.toString() ?? "",
        estimated_cost: estimated,
      }),
    onSuccess: () => {
      setPurpose(""); setDestination(""); setStart(null); setEnd(null); setEstimated(""); setError(null);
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
    {
      id: "purpose",
      header: "Trip",
      isRowHeader: true,
      cell: (row) => (
        <div className="min-w-0">
          <p className="truncate text-body-2-medium text-text-primary">{row.purpose}</p>
          <p className="truncate text-caption-1-regular text-text-tertiary">Requested {formatDateTime(row.created_at)}</p>
        </div>
      ),
    },
    { id: "destination", header: "Destination", cell: (row) => row.destination },
    {
      id: "employee",
      header: "Traveler",
      cell: (row) => employeeName.get(row.employee_id) ?? row.employee_id.slice(0, 8),
    },
    {
      id: "period",
      header: "Dates",
      cell: (row) => (
        <span className="whitespace-nowrap">
          {formatDate(row.travel_start)} – {formatDate(row.travel_end)}
        </span>
      ),
    },
    { id: "estimated", header: "Estimated", cell: (row) => `${row.currency} ${Number(row.estimated_cost).toLocaleString()}` },
    { id: "actual", header: "Actual", cell: (row) => (row.actual_cost ? `${row.currency} ${Number(row.actual_cost).toLocaleString()}` : "—") },
    {
      id: "status",
      header: "Status",
      cell: (row) => <StatusBadge tone={STATUS_TONE[row.status]}>{sentence(row.status)}</StatusBadge>,
    },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <div className="flex justify-end gap-1">
          {nextActions(row, canApprove).map((action) => (
            <Button
              key={action.status}
              variant="ghost"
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

  const travelRows = (travel.data?.data ?? []).filter((row) => {
    const query = search.trim().toLowerCase();
    if (!query) return true;
    return `${row.purpose} ${row.destination} ${employeeName.get(row.employee_id) ?? ""}`.toLowerCase().includes(query);
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Travel"
        description="Business travel requests with manager approval and actual-cost closure."
        actions={
          <DrawerTrigger>
            <Button variant="primary" size="small" leadingIcon={RiAddLine}>New trip</Button>
            <Drawer placement="end" size="lg" aria-label="New travel request">
              <DrawerHeader title="New travel request" description="Starts as draft; submit it for your manager's approval." />
              <DrawerBody className="flex flex-col gap-4 py-2">
                <Input label="Purpose" value={purpose} onChange={setPurpose} placeholder="Client workshop" />
                <Input label="Destination" value={destination} onChange={setDestination} placeholder="Bengaluru" />
                <div className="grid grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1">
                    <span className="text-body-medium text-text-primary">Start date</span>
                    <DatePicker aria-label="Start date" value={start} onChange={setStart} maxValue={end ?? undefined} />
                  </div>
                  <div className="flex flex-col gap-1">
                    <span className="text-body-medium text-text-primary">End date</span>
                    <DatePicker aria-label="End date" value={end} onChange={setEnd} minValue={start ?? undefined} />
                  </div>
                </div>
                <Input label="Estimated cost" value={estimated} onChange={setEstimated} inputMode="decimal" placeholder="20000.00" />
                {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
              </DrawerBody>
              <DrawerFooter>
                <Button
                  variant="primary"
                  disabled={!purpose.trim() || !destination.trim() || !start || !end || !estimated || create.isPending}
                  onClick={() => create.mutate()}
                >
                  {create.isPending ? "Creating…" : "Create request"}
                </Button>
              </DrawerFooter>
            </Drawer>
          </DrawerTrigger>
        }
      />
      {error && !acting && (
        <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>
      )}

      <DataTable
        aria-label="Travel requests"
        columns={columns}
        rows={travelRows}
        rowId={(row) => row.id}
        isLoading={travel.isLoading}
        error={
          travel.isError ? (
            <ErrorState
              message="Unable to load travel requests"
              retry={<Button variant="secondary" size="small" onClick={() => travel.refetch()}>Try again</Button>}
            />
          ) : undefined
        }
        empty={
          <EmptyState
            icon={RiFlightTakeoffLine}
            title={statusFilter !== "all" || search ? "No trips match these filters" : "No travel requests"}
            body={
              statusFilter !== "all" || search
                ? "Clear the filters to see every request."
                : "Plan a business trip and get it approved before you go."
            }
          />
        }
        toolbar={
          <>
            <SearchField
              aria-label="Search travel requests"
              placeholder="Search purpose, destination or traveler"
              value={search}
              onChange={setSearch}
              isLoading={travel.isFetching}
              className="w-full sm:w-72"
            />
            <Select aria-label="Status" selectedKey={statusFilter} onSelectionChange={(key) => setStatusFilter(String(key))} className="w-44">
              <SelectItem id="all">All statuses</SelectItem>
              <SelectItem id="draft">Draft</SelectItem>
              <SelectItem id="submitted">Submitted</SelectItem>
              <SelectItem id="approved">Approved</SelectItem>
              <SelectItem id="rejected">Rejected</SelectItem>
              <SelectItem id="completed">Completed</SelectItem>
              <SelectItem id="cancelled">Cancelled</SelectItem>
            </Select>
          </>
        }
        onResetFilters={() => { setStatusFilter("all"); setSearch(""); }}
        filtersActive={statusFilter !== "all" || search !== ""}
      />

      {acting && (
        <Drawer placement="end" size="lg" aria-label="Update travel request" isOpen onOpenChange={(open) => !open && setActing(null)}>
          <DrawerHeader
            title={`${acting.status === "completed" ? "Complete" : sentence(acting.status)} trip`}
            description={`${acting.row.purpose} · ${acting.row.destination}`}
          />
          <DrawerBody className="flex flex-col gap-4 py-2">
            <dl className="grid grid-cols-2 gap-3 rounded-2xl border border-separator-border bg-background-secondary-default p-4">
              <div>
                <dt className="text-caption-1-medium text-text-tertiary">Dates</dt>
                <dd className="text-body-2-medium text-text-primary">
                  {formatDate(acting.row.travel_start)} – {formatDate(acting.row.travel_end)}
                </dd>
              </div>
              <div>
                <dt className="text-caption-1-medium text-text-tertiary">Estimated cost</dt>
                <dd className="text-body-2-medium text-text-primary">{acting.row.currency} {Number(acting.row.estimated_cost).toLocaleString()}</dd>
              </div>
            </dl>
            {acting.needsCost && (
              <Input label="Actual cost" value={actualCost} onChange={setActualCost} inputMode="decimal" placeholder="18500.00" />
            )}
            <Textarea label={acting.status === "rejected" ? "Reason" : "Note (optional)"} value={note} onChange={setNote} rows={3} />
            {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          </DrawerBody>
          <DrawerFooter>
            <Button variant="secondary" size="small" onClick={() => setActing(null)}>Cancel</Button>
            <Button
              variant={acting.status === "rejected" ? "danger" : "primary"}
              size="small"
              disabled={(acting.needsCost ? !actualCost : false) || act.isPending}
              onClick={() => act.mutate()}
            >
              {act.isPending ? "Saving…" : "Confirm"}
            </Button>
          </DrawerFooter>
        </Drawer>
      )}
    </div>
  );
}
