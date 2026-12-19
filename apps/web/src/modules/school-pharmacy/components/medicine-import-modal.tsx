"use client";

import { useMemo, useState } from "react";
import { read, utils } from "xlsx";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import {
  RiAlertLine,
  RiCheckLine,
  RiDownloadLine,
  RiUploadLine,
} from "@/lib/icons";

import { FileUpload } from "@workspace/ui/components/base/file-upload/file-upload";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@workspace/ui/components/base/modal/modal";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { api } from "@workspace/api-client/client";
import { useMedicineCategories } from "@workspace/api-client/hooks";
import { toast } from "@workspace/ui/components/base/toast/toast";
import type { Medicine } from "@workspace/shared/types";

import { downloadCsv } from "./pharmacy-utils";

const TEMPLATE_COLUMNS = [
  "name",
  "category",
  "generic_name",
  "brand_name",
  "strength",
  "dosage_form",
  "manufacturer",
  "supplier",
  "min_stock_threshold",
] as const;

/** Header spelling people actually type in spreadsheets → our field. */
const HEADER_ALIASES: Record<(typeof TEMPLATE_COLUMNS)[number], string[]> = {
  name: ["name", "medicine", "medicine_name", "item", "item_name", "drug"],
  category: ["category", "category_name"],
  generic_name: ["generic_name", "generic", "salt"],
  brand_name: ["brand_name", "brand"],
  strength: ["strength", "dose", "dosage"],
  dosage_form: ["dosage_form", "form", "unit", "unit_dosage_form", "type"],
  manufacturer: ["manufacturer", "maker", "manufactured_by", "company"],
  supplier: ["supplier", "vendor", "distributor"],
  min_stock_threshold: [
    "min_stock_threshold",
    "min_stock",
    "minimum",
    "minimum_level",
    "min_level",
    "reorder_level",
    "alert_level",
  ],
};

type CanonicalField = (typeof TEMPLATE_COLUMNS)[number];

function normalizeHeader(value: string): string {
  return value.trim().toLowerCase().replace(/[\s/\\-]+/g, "_").replace(/[^a-z0-9_]/g, "");
}

const ALIAS_TO_FIELD = new Map<string, CanonicalField>();
for (const [field, aliases] of Object.entries(HEADER_ALIASES) as Array<[CanonicalField, string[]]>) {
  for (const alias of aliases) ALIAS_TO_FIELD.set(normalizeHeader(alias), field);
}

type RawRow = Partial<Record<CanonicalField, string>> & { __line: number };

async function parseSpreadsheet(file: File): Promise<RawRow[]> {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  const workbook =
    extension === "csv"
      ? read(await file.text(), { type: "string" })
      : read(new Uint8Array(await file.arrayBuffer()), { type: "array" });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) return [];
  const sheet = workbook.Sheets[sheetName];
  const json = utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "", raw: false });

  return json
    .map((row, index) => {
      const mapped: RawRow = { __line: index + 2 };
      for (const [key, value] of Object.entries(row)) {
        const field = ALIAS_TO_FIELD.get(normalizeHeader(key));
        if (!field) continue;
        const text = String(value ?? "").trim();
        if (text) mapped[field] = text;
      }
      return mapped;
    })
    .filter((row) => TEMPLATE_COLUMNS.some((field) => row[field]));
}

type RowStatus = "ready" | "warning" | "error" | "exists";

type AnalyzedRow = {
  line: number;
  name: string;
  status: RowStatus;
  issues: string[];
  body: {
    name: string;
    category_id?: string;
    generic_name?: string;
    brand_name?: string;
    strength?: string;
    dosage_form?: string;
    manufacturer?: string;
    supplier?: string;
    min_stock_threshold: number;
  } | null;
};

const STATUS_META: Record<RowStatus, { label: string; tone: "success" | "warning" | "danger" | "neutral" }> = {
  ready: { label: "Ready", tone: "success" },
  warning: { label: "Check", tone: "warning" },
  error: { label: "Fix first", tone: "danger" },
  exists: { label: "Already added", tone: "neutral" },
};

type ImportResult = {
  succeeded: string[];
  failed: Array<{ name: string; message: string }>;
};

export function MedicineImportModal({
  isOpen,
  onOpenChange,
  existingMedicines,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  existingMedicines: Medicine[];
}) {
  const queryClient = useQueryClient();
  const { data: categoriesData } = useMedicineCategories();
  const categories = categoriesData?.data ?? [];

  const [fileName, setFileName] = useState("");
  const [rawRows, setRawRows] = useState<RawRow[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  const reset = () => {
    setFileName("");
    setRawRows([]);
    setParseError(null);
    setProgress(null);
    setResult(null);
  };

  const categoryIdByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const category of categories) map.set(category.name.trim().toLowerCase(), category.id);
    return map;
  }, [categories]);

  const existingNames = useMemo(
    () => new Set(existingMedicines.map((medicine) => medicine.name.trim().toLowerCase())),
    [existingMedicines],
  );

  const analyzed = useMemo<AnalyzedRow[]>(() => {
    const seenNames = new Map<string, number>();
    return rawRows.map((row) => {
      const issues: string[] = [];
      const name = (row.name ?? "").trim();
      const categoryName = (row.category ?? "").trim();
      let categoryId: string | undefined;
      let minStock = 0;

      if (!name) issues.push("Missing medicine name");
      const minStockText = (row.min_stock_threshold ?? "").trim();
      if (minStockText) {
        const parsed = Number.parseInt(minStockText, 10);
        if (!Number.isFinite(parsed) || parsed < 0) {
          issues.push(`Minimum level “${minStockText}” is not a whole number ≥ 0`);
        } else {
          minStock = parsed;
        }
      }
      if (categoryName) {
        categoryId = categoryIdByName.get(categoryName.toLowerCase());
        if (!categoryId) issues.push(`Category “${categoryName}” not found, will import without it`);
      }
      if (name) {
        const key = name.toLowerCase();
        const firstLine = seenNames.get(key);
        if (firstLine !== undefined) issues.push(`Duplicate of row ${firstLine}`);
        else seenNames.set(key, row.__line);
      }

      const exists = name !== "" && existingNames.has(name.toLowerCase());
      const hardError =
        !name ||
        issues.some((issue) => issue.startsWith("Minimum level") || issue.startsWith("Duplicate"));
      const status: RowStatus = exists
        ? "exists"
        : hardError
          ? "error"
          : issues.length > 0
            ? "warning"
            : "ready";

      return {
        line: row.__line,
        name: name || "Unnamed row",
        status,
        issues: exists ? ["A medicine with this name is already in the catalogue"] : issues,
        body:
          status === "ready" || status === "warning"
            ? {
                name,
                category_id: categoryId,
                generic_name: row.generic_name,
                brand_name: row.brand_name,
                strength: row.strength,
                dosage_form: row.dosage_form,
                manufacturer: row.manufacturer,
                supplier: row.supplier,
                min_stock_threshold: minStock,
              }
            : null,
      };
    });
  }, [rawRows, categoryIdByName, existingNames]);

  const counts = useMemo(() => {
    const result = { ready: 0, warning: 0, error: 0, exists: 0 };
    for (const row of analyzed) result[row.status] += 1;
    return result;
  }, [analyzed]);

  const importable = counts.ready + counts.warning;

  const importMutation = useMutation({
    mutationFn: async (): Promise<ImportResult> => {
      const targets = analyzed.filter((row) => row.body !== null);
      const succeeded: string[] = [];
      const failed: Array<{ name: string; message: string }> = [];
      setProgress({ done: 0, total: targets.length });
      for (const [index, row] of targets.entries()) {
        try {
          await api.createMedicine(row.body as NonNullable<AnalyzedRow["body"]>);
          succeeded.push(row.name);
        } catch (error: any) {
          failed.push({ name: row.name, message: error?.message ?? "Failed to save" });
        }
        setProgress({ done: index + 1, total: targets.length });
      }
      return { succeeded, failed };
    },
    onSuccess: (importResult) => {
      setResult(importResult);
      setProgress(null);
      queryClient.invalidateQueries({ queryKey: ["medicines"] });
      queryClient.invalidateQueries({ queryKey: ["stock-balances"] });
      if (importResult.failed.length === 0) {
        toast.success(
          `${importResult.succeeded.length} ${importResult.succeeded.length === 1 ? "medicine" : "medicines"} added`,
        );
      } else {
        toast.error(
          `${importResult.succeeded.length} added, ${importResult.failed.length} failed`,
        );
      }
    },
    onError: (error: any) => {
      setProgress(null);
      toast.error(error?.message ?? "Import failed");
    },
  });

  const busy = importMutation.isPending;

  return (
    <Modal
      isOpen={isOpen}
      onOpenChange={(next) => {
        if (busy) return;
        if (!next) reset();
        onOpenChange(next);
      }}
      size="lg"
      isDismissable={!busy}
    >
      <ModalHeader
        title="Import medicines"
        description="Upload a .xlsx, .xls or .csv list. Each row becomes a medicine; every row is checked before anything is saved."
      />
      <ModalBody>
        {result ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <StatusBadge tone="success">
                <span className="inline-flex items-center gap-1">
                  <RiCheckLine className="size-3.5" aria-hidden /> {result.succeeded.length} added
                </span>
              </StatusBadge>
              {result.failed.length > 0 ? (
                <StatusBadge tone="danger">
                  <span className="inline-flex items-center gap-1">
                    <RiAlertLine className="size-3.5" aria-hidden /> {result.failed.length} failed
                  </span>
                </StatusBadge>
              ) : null}
            </div>
            {result.failed.length > 0 ? (
              <ul className="flex max-h-64 flex-col gap-2 overflow-y-auto">
                {result.failed.map((failure, index) => (
                  <li key={`${failure.name}-${index}`} className="rounded-xl border border-border-button-default px-3 py-2">
                    <p className="text-body-2-medium text-text-primary">{failure.name}</p>
                    <p className="mt-0.5 text-caption-1-regular text-text-error-primary">{failure.message}</p>
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="text-caption-1-regular text-text-tertiary">
              Failed rows were not saved. Fix the file and upload it again.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <FileUpload
              allowedExtensions={["csv", "xls", "xlsx"]}
              maxBytes={5 * 1024 * 1024}
              onUploadComplete={async (file) => {
                reset();
                setFileName(file.name);
                try {
                  const rows = await parseSpreadsheet(file);
                  setRawRows(rows);
                  if (rows.length === 0) {
                    setParseError("No data rows found. The first row must be the column headers.");
                  }
                } catch {
                  setParseError("Could not read this file. Check that it is a valid Excel or CSV file.");
                }
              }}
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-caption-1-regular text-text-tertiary">
                Columns: {TEMPLATE_COLUMNS.join(", ")}. Only <strong className="font-medium text-text-secondary">name</strong> is required.
              </p>
              <Button
                variant="secondary"
                size="small"
                leadingIcon={RiDownloadLine}
                onClick={() => downloadCsv("medicines-import-template.csv", [...TEMPLATE_COLUMNS], [])}
              >
                Download template
              </Button>
            </div>

            {parseError ? (
              <p role="alert" className="flex items-center gap-1.5 text-caption-1-regular text-text-error-primary">
                <RiAlertLine className="size-3.5 shrink-0" aria-hidden />
                {parseError}
              </p>
            ) : null}

            {fileName && !parseError ? (
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="truncate text-body-2-medium text-text-primary">
                    {fileName}
                    <span className="ms-2 text-caption-1-regular font-normal text-text-tertiary">
                      {analyzed.length} rows
                    </span>
                  </p>
                  <Button variant="ghost" size="xs" onClick={reset} disabled={busy}>
                    Remove
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <StatusBadge tone="success">{counts.ready} ready</StatusBadge>
                  {counts.warning > 0 ? <StatusBadge tone="warning">{counts.warning} to check</StatusBadge> : null}
                  {counts.error > 0 ? <StatusBadge tone="danger">{counts.error} need fixing</StatusBadge> : null}
                  {counts.exists > 0 ? <StatusBadge tone="neutral">{counts.exists} already added</StatusBadge> : null}
                </div>
                <ul className="flex max-h-64 flex-col divide-y divide-separator-border overflow-y-auto rounded-xl border border-border-button-default">
                  {analyzed.slice(0, 100).map((row) => (
                    <li key={row.line} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                      <span className="w-10 shrink-0 text-caption-1-regular tabular-nums text-text-tertiary">
                        Row {row.line}
                      </span>
                      <span className="min-w-0 truncate text-body-2-medium text-text-primary">{row.name}</span>
                      <span className="ms-auto flex items-center gap-2">
                        {row.issues.map((issue) => (
                          <span
                            key={issue}
                            className={
                              row.status === "error"
                                ? "text-caption-1-regular text-text-error-primary"
                                : row.status === "exists"
                                  ? "text-caption-1-regular text-text-tertiary"
                                  : "text-caption-1-regular text-text-secondary"
                            }
                          >
                            {issue}
                          </span>
                        ))}
                        <StatusBadge tone={STATUS_META[row.status].tone}>{STATUS_META[row.status].label}</StatusBadge>
                      </span>
                    </li>
                  ))}
                </ul>
                {analyzed.length > 100 ? (
                  <p className="text-caption-1-regular text-text-tertiary">
                    Showing the first 100 rows; all {analyzed.length} rows are checked on import.
                  </p>
                ) : null}
              </div>
            ) : null}

            {progress ? (
              <p className="text-body-2-medium tabular-nums text-text-secondary" role="status">
                Importing {progress.done} of {progress.total}…
              </p>
            ) : null}
          </div>
        )}
      </ModalBody>
      <ModalFooter>
        {result ? (
          <Button
            variant="primary"
            size="small"
            onClick={() => {
              reset();
              onOpenChange(false);
            }}
          >
            Done
          </Button>
        ) : (
          <>
            <Button variant="ghost" size="small" onClick={() => onOpenChange(false)} disabled={busy}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="small"
              leadingIcon={RiUploadLine}
              disabled={importable === 0 || busy}
              onClick={() => importMutation.mutate()}
            >
              {busy ? "Importing…" : `Import ${importable} ${importable === 1 ? "medicine" : "medicines"}`}
            </Button>
          </>
        )}
      </ModalFooter>
    </Modal>
  );
}
