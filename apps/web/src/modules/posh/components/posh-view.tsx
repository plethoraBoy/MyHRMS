"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiShieldKeyholeLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Textarea } from "@workspace/ui/components/base/textarea/textarea";
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader, DrawerTrigger } from "@workspace/ui/components/base/drawer/drawer";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { formatDateTime } from "@workspace/shared/format";
import type { PoshCaseRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { useEmployees, usePoshCases } from "@workspace/api-client/hooks";

const STATUS_TONE: Record<PoshCaseRow["status"], StatusTone> = {
  received: "warning",
  inquiry: "info",
  committee_review: "info",
  resolved: "success",
  closed: "neutral",
};

const NEXT: Record<string, { status: string; label: string; needsOutcome?: boolean }> = {
  received: { status: "inquiry", label: "Begin inquiry" },
  inquiry: { status: "committee_review", label: "To committee" },
  committee_review: { status: "resolved", label: "Resolve", needsOutcome: true },
  resolved: { status: "closed", label: "Close" },
};

/** "committee_review" -> "Committee review". */
function humanize(value: string): string {
  const text = value.replaceAll("_", " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function PoshView() {
  const queryClient = useQueryClient();
  const cases = usePoshCases({ page: 1, per_page: 100 });
  const employees = useEmployees({ page: 1, per_page: 100 });
  const employeeName = new Map((employees.data?.data ?? []).map((e) => [e.id, `${e.first_name} ${e.last_name}`]));

  const [error, setError] = useState<string | null>(null);
  const [subjectId, setSubjectId] = useState("");
  const [category, setCategory] = useState("workplace_harassment");
  const [summary, setSummary] = useState("");
  const [acting, setActing] = useState<{ row: PoshCaseRow; next: { status: string; label: string; needsOutcome?: boolean } } | null>(null);
  const [outcome, setOutcome] = useState("");

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["posh"] });
  const fail = (err: unknown, fallback: string) => setError(err instanceof ApiError ? err.message : fallback);

  const create = useMutation({
    mutationFn: () =>
      api.createPoshCase({
        subject_employee_id: subjectId || undefined,
        category,
        summary,
      }),
    onSuccess: () => {
      setSubjectId(""); setSummary(""); setError(null);
      toast.success("Confidential case recorded.");
      refresh();
    },
    onError: (err) => fail(err, "Unable to record case"),
  });

  const act = useMutation({
    mutationFn: () =>
      api.setPoshCaseStatus(acting?.row.id as string, {
        status: acting?.next.status as string,
        outcome: outcome || undefined,
      }),
    onSuccess: () => {
      setActing(null); setOutcome(""); setError(null);
      toast.success("Case updated.");
      refresh();
    },
    onError: (err) => fail(err, "Unable to update case"),
  });

  const columns: DataTableColumn<PoshCaseRow>[] = [
    { id: "ref", header: "Case", isRowHeader: true, cell: (row) => row.case_ref },
    { id: "category", header: "Category", cell: (row) => humanize(row.category) },
    {
      id: "subject",
      header: "Subject",
      cell: (row) =>
        row.subject_employee_id
          ? (employeeName.get(row.subject_employee_id) ?? row.subject_employee_id.slice(0, 8))
          : "—",
    },
    { id: "status", header: "Status", cell: (row) => <StatusBadge tone={STATUS_TONE[row.status]}>{humanize(row.status)}</StatusBadge> },
    { id: "received", header: "Received", cell: (row) => formatDateTime(row.created_at) },
    {
      id: "actions",
      header: "",
      cell: (row) => {
        const next = NEXT[row.status];
        return next ? (
          <Button variant="ghost" size="xs" onClick={() => { setActing({ row, next }); setOutcome(row.outcome); }}>
            {next.label}
          </Button>
        ) : null;
      },
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="POSH cases"
        description="Confidential Internal Committee workspace; visible only to members with POSH permissions."
        actions={
          <DrawerTrigger>
            <Button variant="primary" size="small" leadingIcon={RiAddLine}>
              Record case
            </Button>
            <Drawer placement="end" size="lg" aria-label="Record POSH case">
              <DrawerHeader title="Record confidential case" description="Complaints received by the Internal Committee are recorded here." />
              <DrawerBody className="flex flex-col gap-4 py-2">
                <Select label="Category" selectedKey={category} onSelectionChange={(key) => setCategory(String(key))}>
                  <SelectItem id="workplace_harassment">Workplace harassment</SelectItem>
                  <SelectItem id="sexual_harassment">Sexual harassment</SelectItem>
                  <SelectItem id="discrimination">Discrimination</SelectItem>
                  <SelectItem id="retaliation">Retaliation</SelectItem>
                  <SelectItem id="other">Other</SelectItem>
                </Select>
                <Select label="Subject (optional)" selectedKey={subjectId || "none"} onSelectionChange={(key) => setSubjectId(String(key) === "none" ? "" : String(key))}>
                  <SelectItem id="none">Not recorded</SelectItem>
                  {(employees.data?.data ?? []).map((employee) => (
                    <SelectItem key={employee.id} id={employee.id}>
                      {employee.first_name} {employee.last_name}
                    </SelectItem>
                  ))}
                </Select>
                <Textarea label="Summary" value={summary} onChange={setSummary} rows={4} placeholder="Facts of the complaint, as received." />
                {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
              </DrawerBody>
              <DrawerFooter>
                <Button variant="primary" disabled={!summary.trim() || create.isPending} onClick={() => create.mutate()}>
                  {create.isPending ? "Recording…" : "Record case"}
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
        aria-label="POSH cases"
        columns={columns}
        rows={cases.data?.data ?? []}
        rowId={(row) => row.id}
        isLoading={cases.isLoading}
        error={
          cases.isError ? (
            <ErrorState
              title="Unable to load cases"
              retry={
                <Button variant="secondary" size="small" onClick={() => void cases.refetch()}>
                  Try again
                </Button>
              }
            />
          ) : undefined
        }
        empty={<EmptyState icon={RiShieldKeyholeLine} title="No cases" body="Record a confidential complaint with Record case; it stays visible only to the committee." />}
      />

      {acting && (
        <Drawer placement="end" size="lg" aria-label="Update POSH case" isOpen onOpenChange={(open) => !open && setActing(null)}>
          <DrawerHeader title={`${acting.next.label} — ${acting.row.case_ref}`} description={acting.row.summary} />
          <DrawerBody className="flex flex-col gap-4 py-2">
            {acting.next.needsOutcome && (
              <Textarea label="Outcome summary (required)" value={outcome} onChange={setOutcome} rows={4} />
            )}
            {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          </DrawerBody>
          <DrawerFooter>
            <Button variant="secondary" size="small" onClick={() => setActing(null)}>Cancel</Button>
            <Button variant="primary" size="small" disabled={(acting.next.needsOutcome ? !outcome.trim() : false) || act.isPending} onClick={() => act.mutate()}>
              {act.isPending ? "Saving…" : "Confirm"}
            </Button>
          </DrawerFooter>
        </Drawer>
      )}
    </div>
  );
}
