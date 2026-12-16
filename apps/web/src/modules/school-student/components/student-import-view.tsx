"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { PermissionGate } from "@workspace/ui/components/patterns/permission-gate";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { hasPermission } from "@workspace/shared/permissions";
import { useStudentImports } from "@workspace/api-client/hooks";
import { api } from "@workspace/api-client/client";
import { toast } from "@workspace/ui/components/base/toast/toast";

/** Minimal CSV parser: header row + quoted-field aware splitting. */
function parseCsv(text: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const src = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  const [header, ...body] = rows.filter((r) => r.some((c) => c.trim() !== ""));
  if (!header) return [];
  const keys = header.map((h) => h.trim());
  return body.map((r) => {
    const obj: Record<string, string> = {};
    keys.forEach((k, idx) => {
      obj[k] = (r[idx] ?? "").trim();
    });
    return obj;
  });
}

export function StudentImportView() {
  const queryClient = useQueryClient();
  const { data: jobs } = useStudentImports();
  const [fileName, setFileName] = useState("");
  const [parsedRows, setParsedRows] = useState<Array<Record<string, string>>>([]);

  const createMutate = useMutation({
    mutationFn: async (body: { file_name: string; rows: Array<Record<string, string>> }) => {
      const job = await api.createStudentImport({ file_name: body.file_name });
      const summary = body.rows.length > 0
        ? await api.submitStudentImportRows(job.data.id, body.rows)
        : null;
      return { job: job.data, summary: summary?.data ?? null };
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["student-imports"] });
      setFileName("");
      setParsedRows([]);
      if (res.summary) {
        toast.success(`Import validated: ${res.summary.valid_rows} valid, ${res.summary.error_rows} with errors`);
      } else {
        toast.success("Import job created");
      }
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to create import job"),
  });

  const confirmMutate = useMutation({
    mutationFn: (id: string) => api.confirmStudentImport(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["student-imports"] });
      toast.success("Import confirmed");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to confirm import"),
  });

  const retryMutate = useMutation({
    mutationFn: (id: string) => api.retryStudentImport(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["student-imports"] });
      toast.success("Import retried");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to retry import"),
  });

  const rows = (jobs?.data ?? []).map((j) => ({
    id: j.id,
    file_name: j.file_name,
    status: j.status,
    total_rows: j.total_rows,
    valid_rows: j.valid_rows,
    error_rows: j.error_rows,
  }));

  const columns: DataTableColumn<any>[] = [
    { id: "file_name", header: "File", cell: (row) => row.file_name },
    { id: "status", header: "Status", cell: (row) => row.status },
    { id: "total_rows", header: "Total", cell: (row) => String(row.total_rows) },
    { id: "valid_rows", header: "Valid", cell: (row) => String(row.valid_rows) },
    { id: "error_rows", header: "Errors", cell: (row) => String(row.error_rows) },
    {
      id: "actions",
      header: "Actions",
      cell: (row) => (
        <PermissionGate permissions={[]} require={PERMISSIONS.schoolStudentsImport} fallback={null}>
          <span className="flex gap-1">
            <Button variant="ghost" size="xs" onClick={() => { if (window.confirm("Confirm import?")) confirmMutate.mutate(row.id); }}>
              Confirm
            </Button>
            <Button variant="ghost" size="xs" onClick={() => retryMutate.mutate(row.id)}>
              Retry
            </Button>
          </span>
        </PermissionGate>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title="Bulk Import Students" description="Import students from CSV/XLSX. Invalid rows are reported row-by-row and never silently discarded." />

      <SectionCard className="p-5">
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <input
              aria-label="Student CSV file"
              type="file"
              accept=".csv,text/csv"
              className="text-body-2-regular"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                setFileName(file.name);
                const text = await file.text();
                const rows = parseCsv(text);
                setParsedRows(rows);
                if (rows.length === 0) {
                  toast.error("No data rows found in this CSV (a header row is required)");
                } else {
                  toast.success(`Parsed ${rows.length} rows from ${file.name}`);
                }
              }}
            />
            <PermissionGate permissions={[]} require={PERMISSIONS.schoolStudentsImport} fallback={null}>
              <Button variant="secondary" size="small" onClick={() => { if (!fileName) return toast.error("Choose a CSV file first"); createMutate.mutate({ file_name: fileName, rows: parsedRows }); }} disabled={!fileName || createMutate.isPending}>
                Create Import Job
              </Button>
            </PermissionGate>
          </div>
          {parsedRows.length > 0 ? (
            <p className="text-caption-2-regular text-text-tertiary">
              {parsedRows.length} rows ready. Required columns: student_id, first_name, last_name.
              Date of birth must be YYYY-MM-DD. Invalid rows are reported and never silently discarded.
            </p>
          ) : (
            <p className="text-caption-2-regular text-text-tertiary">
              Choose a CSV file with columns student_id, first_name, last_name (optional: middle_name,
              date_of_birth, gender, admission_date, institution_id, class_id, section_id,
              guardian_primary_name, guardian_primary_phone, guardian_primary_email).
              Rows are validated on submit; use Confirm to insert the valid ones.
            </p>
          )}
        </div>
      </SectionCard>

      <SectionCard title="Import Jobs" className="p-5">
        {rows.length > 0 ? (
          <DataTable
            aria-label="Import Jobs"
            columns={columns}
            rows={rows}
            rowId={(row) => row.id}
            empty={<EmptyState title="No import jobs" />}
          />
        ) : (
          <EmptyState title="No import jobs" body="Create your first import job." />
        )}
      </SectionCard>
    </div>
  );
}
