"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { RiAlertLine, RiDownloadLine, RiFileTextLine } from "@/lib/icons";

import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { Chip } from "@workspace/ui/components/base/badges/chip";
import { FileUpload } from "@workspace/ui/components/base/file-upload/file-upload";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@workspace/ui/components/base/modal/modal";
import { PermissionGate } from "@workspace/ui/components/patterns/permission-gate";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { formatDateTime } from "@workspace/shared/format";
import type { ImportJob, ImportRow } from "@workspace/shared/types";
import { useStudentImports } from "@workspace/api-client/hooks";
import { api } from "@workspace/api-client/client";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { useAuth } from "@/stores/auth-store";

import { ConfirmDialog } from "@/components/confirm-dialog";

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

const REQUIRED_COLUMNS = ["student_id", "first_name", "last_name"];
const OPTIONAL_COLUMNS = [
  "middle_name",
  "date_of_birth",
  "gender",
  "admission_date",
  "institution_id",
  "class_id",
  "section_id",
  "guardian_primary_name",
  "guardian_primary_phone",
  "guardian_primary_email",
];

const STATUS_TONE: Record<string, StatusTone> = {
  pending: "warning",
  completed: "success",
  partially_completed: "info",
};
const STATUS_LABEL: Record<string, string> = {
  pending: "Pending",
  completed: "Completed",
  partially_completed: "Partially completed",
};

function errorText(error: unknown): string {
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error) {
    return String((error as { message: unknown }).message);
  }
  return JSON.stringify(error);
}

function downloadTemplate() {
  const header = [...REQUIRED_COLUMNS, ...OPTIONAL_COLUMNS];
  const blob = new Blob([`${header.join(",")}\n`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "students-import-template.csv";
  link.click();
  URL.revokeObjectURL(url);
}

function ColumnChip({ name, required = false }: { name: string; required?: boolean }) {
  return (
    <Chip variant="caption" color={required ? "blue" : "soft"}>
      {name}
    </Chip>
  );
}

export function StudentImportView() {
  const queryClient = useQueryClient();
  const user = useAuth((state) => state.user);
  const permissions = user?.permissions ?? [];
  const { data: jobs, isLoading, isError, error, refetch } = useStudentImports();
  const [fileName, setFileName] = useState("");
  const [parsedRows, setParsedRows] = useState<Array<Record<string, string>>>([]);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [errorJobId, setErrorJobId] = useState<string | null>(null);

  const detectedColumns = useMemo(
    () => new Set(parsedRows.length > 0 ? Object.keys(parsedRows[0]) : []),
    [parsedRows],
  );
  const missingRequired = REQUIRED_COLUMNS.filter((column) => !detectedColumns.has(column));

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
        toast.success(
          `Import validated: ${res.summary.valid_rows} valid, ${res.summary.error_rows} with errors`,
        );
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

  const errorsQuery = useQuery({
    queryKey: ["student-import-errors", errorJobId],
    queryFn: () => api.studentImportErrors(errorJobId as string),
    enabled: errorJobId !== null,
  });

  const jobsList: ImportJob[] = jobs?.data ?? [];
  const jobsById = useMemo(
    () => new Map(jobsList.map((job) => [job.id, job])),
    [jobsList],
  );
  const errorDialogJob = errorJobId ? jobsById.get(errorJobId) : undefined;
  const confirmDialogJob = confirmId ? jobsById.get(confirmId) : undefined;

  const columns: DataTableColumn<ImportJob>[] = [
    {
      id: "file_name",
      header: "File",
      isRowHeader: true,
      cell: (row) => (
        <span className="flex min-w-0 items-center gap-2">
          <RiFileTextLine aria-hidden className="size-4 shrink-0 text-foreground-icon-tertiary" />
          <span className="truncate font-medium text-text-primary">{row.file_name}</span>
        </span>
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: (row) => (
        <StatusBadge tone={STATUS_TONE[row.status] ?? "neutral"}>
          {STATUS_LABEL[row.status] ?? row.status}
        </StatusBadge>
      ),
    },
    { id: "total_rows", header: "Rows", cell: (row) => <span className="tabular-nums">{row.total_rows}</span> },
    {
      id: "valid_rows",
      header: "Valid",
      cell: (row) => <span className="tabular-nums text-text-primary">{row.valid_rows}</span>,
    },
    {
      id: "error_rows",
      header: "Errors",
      cell: (row) =>
        row.error_rows > 0 ? (
          <span className="font-medium tabular-nums text-text-error-primary">{row.error_rows}</span>
        ) : (
          <span className="tabular-nums text-text-tertiary">0</span>
        ),
    },
    {
      id: "created_at",
      header: "Created",
      cell: (row) => (
        <span className="whitespace-nowrap text-text-secondary">{formatDateTime(row.created_at)}</span>
      ),
    },
    {
      id: "actions",
      header: "Actions",
      cell: (row) => (
        <PermissionGate permissions={permissions} require={PERMISSIONS.schoolStudentsImport} fallback={null}>
          <span className="flex flex-wrap justify-end gap-1">
            {row.status === "pending" && row.valid_rows > 0 && (
              <Button variant="primary" size="xs" onClick={() => setConfirmId(row.id)}>
                Confirm
              </Button>
            )}
            {row.status !== "pending" && (
              <Button variant="secondary" size="xs" onClick={() => retryMutate.mutate(row.id)}>
                Retry
              </Button>
            )}
            {row.error_rows > 0 && (
              <Button variant="ghost" size="xs" onClick={() => setErrorJobId(row.id)}>
                View errors
              </Button>
            )}
          </span>
        </PermissionGate>
      ),
    },
  ];

  const canSubmit = fileName !== "" && parsedRows.length > 0 && missingRequired.length === 0;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Bulk import students"
        description="Import students from CSV. Invalid rows are reported row by row and never silently discarded."
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <SectionCard
          title="Upload CSV"
          description="Pick or drop a file, check the detected columns, then validate."
          bodyClassName="p-5"
          className="xl:col-span-2"
        >
          <div className="flex flex-col gap-4">
            <FileUpload
              allowedExtensions={["csv"]}
              maxBytes={2 * 1024 * 1024}
              onUploadComplete={async (file) => {
                setFileName(file.name);
                const rows = parseCsv(await file.text());
                setParsedRows(rows);
                if (rows.length === 0) {
                  toast.error("No data rows found in this CSV (a header row is required)");
                } else {
                  toast.success(`Parsed ${rows.length} rows from ${file.name}`);
                }
              }}
            />

            {fileName ? (
              <div className="flex flex-col gap-3 rounded-2xl border border-border-button-default p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <RiFileTextLine aria-hidden className="size-4 shrink-0 text-foreground-icon-secondary" />
                    <p className="truncate text-body-2-medium text-text-primary">{fileName}</p>
                    <span className="shrink-0 text-caption-1-regular text-text-tertiary">
                      {parsedRows.length} rows
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => {
                        setFileName("");
                        setParsedRows([]);
                      }}
                    >
                      Remove
                    </Button>
                    <PermissionGate
                      permissions={permissions}
                      require={PERMISSIONS.schoolStudentsImport}
                      fallback={null}
                    >
                      <Button
                        variant="primary"
                        size="small"
                        disabled={!canSubmit || createMutate.isPending}
                        onClick={() => createMutate.mutate({ file_name: fileName, rows: parsedRows })}
                      >
                        {createMutate.isPending ? "Validating…" : "Validate and create job"}
                      </Button>
                    </PermissionGate>
                  </div>
                </div>
                {missingRequired.length > 0 ? (
                  <p className="flex items-center gap-1.5 text-caption-1-regular text-text-error-primary">
                    <RiAlertLine aria-hidden className="size-3.5 shrink-0" />
                    Missing required columns: {missingRequired.join(", ")}
                  </p>
                ) : (
                  <p className="text-caption-1-regular text-text-tertiary">
                    All required columns detected. Rows are validated on submit; use Confirm to insert
                    the valid ones.
                  </p>
                )}
              </div>
            ) : (
              <p className="text-caption-1-regular text-text-tertiary">
                Pick or drop a CSV file above. Dates must be YYYY-MM-DD.
              </p>
            )}
          </div>
        </SectionCard>

        <SectionCard
          title="CSV format"
          description="One header row, then one row per student."
          bodyClassName="p-5"
        >
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <p className="text-caption-1-semibold text-text-tertiary">Required</p>
              <div className="flex flex-wrap gap-1.5">
                {REQUIRED_COLUMNS.map((column) => (
                  <ColumnChip key={column} name={column} required />
                ))}
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <p className="text-caption-1-semibold text-text-tertiary">Optional</p>
              <div className="flex flex-wrap gap-1.5">
                {OPTIONAL_COLUMNS.map((column) => (
                  <ColumnChip key={column} name={column} />
                ))}
              </div>
            </div>
            <Button variant="secondary" size="small" leadingIcon={RiDownloadLine} onClick={downloadTemplate}>
              Download template
            </Button>
          </div>
        </SectionCard>
      </div>

      <SectionCard title="Import jobs" bodyClassName="p-5">
        <DataTable
          flush
          aria-label="Import jobs"
          columns={columns}
          rows={jobsList}
          rowId={(row) => row.id}
          isLoading={isLoading}
          error={
            isError ? (
              <ErrorState
                title="Could not load import jobs"
                message={error instanceof Error ? error.message : "The import history request failed. Try again."}
                retry={
                  <Button variant="secondary" size="small" onClick={() => refetch()}>
                    Try again
                  </Button>
                }
              />
            ) : undefined
          }
          empty={
            <EmptyState
              icon={RiFileTextLine}
              title="No import jobs yet"
              body="Upload a CSV above to create your first import job."
            />
          }
        />
      </SectionCard>

      <ConfirmDialog
        open={confirmId !== null}
        title="Confirm import?"
        description={
          confirmDialogJob
            ? `Insert ${confirmDialogJob.valid_rows} valid rows. Rows with errors stay in the job and can be retried after fixing.`
            : undefined
        }
        confirmLabel="Confirm import"
        danger={false}
        onConfirm={() => {
          if (confirmId) confirmMutate.mutate(confirmId);
          setConfirmId(null);
        }}
        onCancel={() => setConfirmId(null)}
      />

      <Modal
        isOpen={errorJobId !== null}
        onOpenChange={(next) => (!next ? setErrorJobId(null) : undefined)}
        size="lg"
      >
        <ModalHeader
          title="Import errors"
          description={
            errorDialogJob
              ? `${errorDialogJob.error_rows} of ${errorDialogJob.total_rows} rows in ${errorDialogJob.file_name} have errors.`
              : undefined
          }
        />
        <ModalBody>
          {errorsQuery.isPending ? (
            <p className="text-body-2-regular text-text-secondary">Loading…</p>
          ) : errorsQuery.isError ? (
            <p className="text-body-2-regular text-text-error-primary">
              Unable to load the errors for this job.
            </p>
          ) : (errorsQuery.data?.data ?? []).length === 0 ? (
            <p className="text-body-2-regular text-text-secondary">No error rows.</p>
          ) : (
            <ul className="flex max-h-80 flex-col gap-2 overflow-y-auto">
              {(errorsQuery.data?.data ?? []).map((row: ImportRow) => (
                <li
                  key={row.id}
                  className="rounded-xl border border-border-button-default px-3 py-2"
                >
                  <p className="text-caption-1-semibold text-text-tertiary">Row {row.row_number}</p>
                  <ul className="mt-1 flex flex-col gap-0.5">
                    {(row.errors.length > 0 ? row.errors : ["invalid row"]).map((error, index) => (
                      <li key={index} className="text-caption-1-regular text-text-error-primary">
                        {errorText(error)}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" size="small" onClick={() => setErrorJobId(null)}>
            Close
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}
