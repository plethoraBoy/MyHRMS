"use client";

import { useMemo, useState } from "react";

import { RiFilter3Line, RiHistoryLine } from "@/lib/icons";

import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { Modal, ModalFooter, ModalHeader } from "@workspace/ui/components/base/modal/modal";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { formatDate } from "@workspace/shared/format";
import { useAuditLog } from "@workspace/api-client/hooks";
import { cx } from "@workspace/ui/utils/cx";

const MODULE_LABELS: Record<string, string> = {
  op_cases: "OP Cases",
  op_case: "OP Cases",
  students: "Students",
  student: "Students",
  health_camps: "Health Camps",
  health_camp: "Health Camps",
  health_assessments: "Health Assessments",
  medicines: "Medicines",
  medicine: "Medicines",
  users: "Users",
  user: "Users",
  roles: "Roles",
  complaints: "Complaint Master",
  complaint_categories: "Complaint Master",
  institutions: "Institutions",
  academic_years: "Academic Years",
  classes: "Classes",
  sections: "Sections",
  stock: "Stock",
  dashboard: "Dashboard",
  tenant_settings: "Organization Settings",
  audit_logs: "Audit Logs",
};

function moduleLabel(entityType: string): string {
  if (MODULE_LABELS[entityType]) return MODULE_LABELS[entityType];
  return entityType
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function actionCategory(action: string): string {
  const value = action.toLowerCase();
  if (value.includes("deleted") || value.includes("archived") || value.includes("deactivated")) {
    return "Deleted";
  }
  if (value.includes("login")) return "Login";
  if (value.includes("logout")) return "Logout";
  if (value.includes("export")) return "Exported";
  if (value.includes("view")) return "Viewed";
  if (value.includes("updat") || value.includes("changed") || value.includes("status")) {
    return "Updated";
  }
  if (
    value.includes("creat") ||
    value.includes("register") ||
    value.includes("issued") ||
    value.includes("received") ||
    value.includes("record")
  ) {
    return "Created";
  }
  return "Other";
}

function actionDotClass(category: string): string {
  if (category === "Created") return "bg-state-success-text";
  if (category === "Deleted") return "bg-text-error-primary";
  if (category === "Updated") return "bg-accent-600";
  return "bg-foreground-icon-quaternary";
}

function initialsOf(name: string): string {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

export function SchoolAuditLogsView() {
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(50);
  const { data, isLoading } = useAuditLog(page, perPage, true);

  const [draftModule, setDraftModule] = useState("all");
  const [draftAction, setDraftAction] = useState("all");
  const [draftUser, setDraftUser] = useState("all");
  const [draftFrom, setDraftFrom] = useState("");
  const [draftTo, setDraftTo] = useState("");
  const [appliedModule, setAppliedModule] = useState("all");
  const [appliedAction, setAppliedAction] = useState("all");
  const [appliedUser, setAppliedUser] = useState("all");
  const [appliedFrom, setAppliedFrom] = useState("");
  const [appliedTo, setAppliedTo] = useState("");
  const [search, setSearch] = useState("");

  const allRows: any[] = data?.data ?? [];
  const total = data?.meta?.total ?? allRows.length;
  const totalPages = Math.max(Math.ceil(total / perPage), 1);

  const moduleOptions = useMemo(() => {
    const labels = [...new Set(allRows.map((row: any) => moduleLabel(String(row[2] ?? ""))))];
    return labels.filter(Boolean).sort();
  }, [allRows]);
  const userOptions = useMemo(() => {
    const names = [...new Set(allRows.map((row: any) => String(row[5] ?? "System")))];
    return names.sort();
  }, [allRows]);

  const needle = search.trim().toLowerCase();
  const rows = allRows.filter((row: any) => {
    if (appliedModule !== "all" && moduleLabel(String(row[2] ?? "")) !== appliedModule) return false;
    if (appliedAction !== "all" && actionCategory(String(row[1] ?? "")) !== appliedAction) return false;
    if (appliedUser !== "all" && String(row[5] ?? "System") !== appliedUser) return false;
    const day = String(row[3] ?? "").slice(0, 10);
    if (appliedFrom && day < appliedFrom) return false;
    if (appliedTo && day > appliedTo) return false;
    if (needle) {
      const haystack = `${row[1] ?? ""} ${row[2] ?? ""} ${row[5] ?? ""} ${row[0] ?? ""}`.toLowerCase();
      if (!haystack.includes(needle)) return false;
    }
    return true;
  });

  const applyFilters = () => {
    setAppliedModule(draftModule);
    setAppliedAction(draftAction);
    setAppliedUser(draftUser);
    setAppliedFrom(draftFrom);
    setAppliedTo(draftTo);
  };
  const clearFilters = () => {
    setDraftModule("all");
    setDraftAction("all");
    setDraftUser("all");
    setDraftFrom("");
    setDraftTo("");
    setAppliedModule("all");
    setAppliedAction("all");
    setAppliedUser("all");
    setAppliedFrom("");
    setAppliedTo("");
    setSearch("");
  };

  const [diffOpen, setDiffOpen] = useState(false);
  const [diffMeta, setDiffMeta] = useState<unknown>(null);

  const columns: DataTableColumn<any>[] = [
    {
      id: "datetime", isRowHeader: true,
      header: "Date / Time",
      cell: (row: any) => (
        <span className="flex flex-col whitespace-nowrap">
          <span className="text-body-2-medium text-text-primary">{formatDate(row[3])}</span>
          <span className="text-caption-1-regular tabular-nums text-text-tertiary">
            {String(row[3] ?? "").slice(11, 16)}
          </span>
        </span>
      ),
    },
    {
      id: "user",
      header: "User",
      cell: (row: any) => {
        const name = String(row[5] ?? "System");
        const roleText = String(row[6] ?? "");
        return (
          <span className="flex items-center gap-2.5">
            <span
              aria-hidden
              className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent-950 text-caption-1-semibold text-text-white"
            >
              {initialsOf(name) || "S"}
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-body-2-medium text-text-primary">{name}</span>
              {roleText && (
                <span className="truncate text-caption-1-regular text-text-tertiary">{roleText}</span>
              )}
            </span>
          </span>
        );
      },
    },
    {
      id: "action",
      header: "Action",
      cell: (row: any) => {
        const category = actionCategory(String(row[1] ?? ""));
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-background-secondary-default px-2 py-0.5 text-caption-1-medium text-text-secondary">
            <span aria-hidden className={cx("size-1.5 shrink-0 rounded-full", actionDotClass(category))} />
            {category}
          </span>
        );
      },
    },
    {
      id: "module",
      header: "Module",
      cell: (row: any) => (
        <span className="rounded-md bg-background-secondary-default px-2 py-0.5 text-caption-1-medium text-text-secondary">
          {moduleLabel(String(row[2] ?? ""))}
        </span>
      ),
    },
    {
      id: "record",
      header: "Record",
      cell: (row: any) =>
        row[0] ? (
          <span className="font-mono text-caption-1-medium text-text-secondary">
            #{String(row[0]).slice(0, 8)}
          </span>
        ) : (
          <span className="text-text-tertiary">-</span>
        ),
    },
    {
      id: "changes",
      header: "Changes",
      cell: (row: any) => {
        const metadata = row[7] as Record<string, unknown> | undefined;
        const hasChanges =
          metadata && typeof metadata === "object" && Object.keys(metadata).length > 0;
        if (!hasChanges) return <span className="text-text-tertiary">—</span>;
        return (
          <Button
            variant="secondary"
            size="xs"
            onClick={() => {
              setDiffMeta(metadata);
              setDiffOpen(true);
            }}
          >
            Diff
          </Button>
        );
      },
    },
  ];

  const pageButtonClass = (active: boolean, disabled: boolean) =>
    cx(
      "flex h-9 min-w-9 items-center justify-center rounded-lg border px-2 text-body-2-medium outline-none transition-colors",
      "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
      active
        ? "border-accent-600 bg-accent-600 text-text-white"
        : "border-border-button-default bg-background-primary-default text-text-secondary hover:bg-background-secondary-hover",
      disabled && "cursor-not-allowed opacity-40 hover:bg-background-primary-default",
    );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="flex items-center gap-2 text-title-2-semibold text-text-primary">
          <RiHistoryLine className="size-6 text-accent-600" aria-hidden />
          Audit Logs
        </h1>
        <p className="text-body-2-regular text-text-tertiary">
          Showing last {total.toLocaleString()} records
        </p>
      </div>

      {/* Filters */}
      <SectionCard className="p-4 sm:p-5">
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-[1fr_1fr_1fr_1fr_1fr_auto]">
          <div>
            <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Module</label>
            <Select aria-label="Module" selectedKey={draftModule} onSelectionChange={(key) => setDraftModule(key ? String(key) : "all")} className="w-full">
              <SelectItem id="all">All Modules</SelectItem>
              {moduleOptions.map((label) => (
                <SelectItem key={label} id={label}>{label}</SelectItem>
              ))}
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Action</label>
            <Select aria-label="Action" selectedKey={draftAction} onSelectionChange={(key) => setDraftAction(key ? String(key) : "all")} className="w-full">
              <SelectItem id="all">All Actions</SelectItem>
              {["Created", "Updated", "Deleted", "Login", "Logout", "Exported", "Viewed", "Other"].map((label) => (
                <SelectItem key={label} id={label}>{label}</SelectItem>
              ))}
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-caption-1-semibold text-text-tertiary">User</label>
            <Select aria-label="User" selectedKey={draftUser} onSelectionChange={(key) => setDraftUser(key ? String(key) : "all")} className="w-full">
              <SelectItem id="all">All Users</SelectItem>
              {userOptions.map((name) => (
                <SelectItem key={name} id={name}>{name}</SelectItem>
              ))}
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Date From</label>
            <Input value={draftFrom} onChange={(v: string) => setDraftFrom(v)} type="date" aria-label="Date from" />
          </div>
          <div>
            <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Date To</label>
            <Input value={draftTo} onChange={(v: string) => setDraftTo(v)} type="date" aria-label="Date to" />
          </div>
          <div className="flex items-end gap-2">
            <Button variant="primary" size="small" leadingIcon={RiFilter3Line} onClick={applyFilters}>
              Filter
            </Button>
            <Button variant="secondary" size="small" onClick={clearFilters}>
              Clear
            </Button>
          </div>
        </div>
      </SectionCard>

      {/* Table */}
      <SectionCard className="p-5">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Select
                aria-label="Entries per page"
                selectedKey={String(perPage)}
                onSelectionChange={(key) => {
                  setPerPage(Number(key));
                  setPage(1);
                }}
                className="w-20"
              >
                {[5, 10, 25, 50, 100].map((count) => (
                  <SelectItem key={count} id={String(count)}>{count}</SelectItem>
                ))}
              </Select>
              <span className="text-body-2-regular text-text-secondary">entries per page</span>
            </div>
            <div className="w-full sm:w-64">
              <Input
                value={search}
                onChange={(value: string) => setSearch(value)}
                placeholder="Search logs..."
                aria-label="Search audit logs"
              />
            </div>
          </div>

          {isLoading ? (
            <div className="flex h-64 items-center justify-center text-body-regular text-text-tertiary">
              Loading…
            </div>
          ) : (
            <DataTable flush
              aria-label="Audit Logs"
              columns={columns}
              rows={rows}
              rowId={(row: any) =>
                `${String(row[3] ?? "")}-${String(row[1] ?? "")}-${String(row[0] ?? "none")}-${String(row[4] ?? "none")}`
              }
              empty={<EmptyState title="No audit logs" body="No audit events recorded yet." />}
            />
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-body-2-regular text-text-secondary">
              {total === 0
                ? "Showing 0 of 0 entries"
                : `Showing ${(page - 1) * perPage + 1} to ${Math.min(page * perPage, total)} of ${total} ${total === 1 ? "entry" : "entries"}`}
            </p>
            <nav aria-label="Audit log pages" className="flex items-center gap-1.5">
              <button type="button" aria-label="First page" className={pageButtonClass(false, page <= 1)} disabled={page <= 1} onClick={() => setPage(1)}>«</button>
              <button type="button" aria-label="Previous page" className={pageButtonClass(false, page <= 1)} disabled={page <= 1} onClick={() => setPage((c) => Math.max(c - 1, 1))}>‹</button>
              <span aria-current="page" className={pageButtonClass(true, false)}>{page}</span>
              <button type="button" aria-label="Next page" className={pageButtonClass(false, page >= totalPages)} disabled={page >= totalPages} onClick={() => setPage((c) => Math.min(c + 1, totalPages))}>›</button>
              <button type="button" aria-label="Last page" className={pageButtonClass(false, page >= totalPages)} disabled={page >= totalPages} onClick={() => setPage(totalPages)}>»</button>
            </nav>
          </div>
        </div>
      </SectionCard>

      <Modal isOpen={diffOpen} onOpenChange={setDiffOpen}>
        <ModalHeader title="Audit Changes">
          <pre className="max-h-96 overflow-auto rounded-xl border border-separator-border bg-background-secondary-default p-3 text-caption-1-regular text-text-primary">
            {JSON.stringify(diffMeta, null, 2)}
          </pre>
        </ModalHeader>
        <ModalFooter>
          <Button variant="secondary" size="small" onClick={() => setDiffOpen(false)}>
            Close
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}
