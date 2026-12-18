"use client";
import { useAuth } from "@/stores/auth-store";

import { useState } from "react";

import {
  RiAddLine,
  RiBankLine,
  RiBuilding2Line,
  RiDeleteBinLine,
  RiEditLine,
  RiEyeLine,
  RiFileExcel2Line,
  RiMedalLine,
  RiStackLine,
} from "@/lib/icons";

import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { Modal, ModalFooter, ModalHeader } from "@workspace/ui/components/base/modal/modal";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { PermissionGate } from "@workspace/ui/components/patterns/permission-gate";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { useSchools } from "@workspace/api-client/hooks";
import { api } from "@workspace/api-client/client";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { cx } from "@workspace/ui/utils/cx";
import { useDebouncedValue } from "@/lib/use-debounced-value";

const STATUS_TONE: Record<string, "success" | "warning" | "danger" | "info" | "neutral"> = {
  active: "success",
  suspended: "warning",
  archived: "neutral",
};

type InstitutionType = "school" | "college" | "academy";

function institutionType(row: any): InstitutionType | undefined {
  const raw = String(row?.configuration?.institution_type ?? row?.configuration?.type ?? "").toLowerCase();
  return raw === "school" || raw === "college" || raw === "academy" ? raw : undefined;
}

function TypeBadge({ type }: { type?: InstitutionType }) {
  if (!type) return <span className="text-text-tertiary">—</span>;
  if (type === "school") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-accent-600 px-2 py-0.5 text-caption-1-medium text-accent-600">
        <RiBuilding2Line className="size-3.5 shrink-0" aria-hidden />
        School
      </span>
    );
  }
  if (type === "college") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-state-success-text px-2 py-0.5 text-caption-1-medium text-state-success-text">
        <RiBankLine className="size-3.5 shrink-0" aria-hidden />
        College
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-border-button-hover bg-background-secondary-default px-2 py-0.5 text-caption-1-medium text-text-primary">
      <RiMedalLine className="size-3.5 shrink-0" aria-hidden />
      Academy
    </span>
  );
}

function csvEscape(value: unknown): string {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function InstitutionsView() {
  const queryClient = useQueryClient();
  const user = useAuth((state) => state.user);
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search);
  const { data, isLoading } = useSchools({
    page,
    per_page: perPage,
    search: debouncedSearch.trim() || undefined,
  });
  const total = data?.meta?.total ?? 0;
  const totalPages = Math.max(Math.ceil(total / perPage), 1);

  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState(false);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [status, setStatus] = useState("active");
  const [type, setType] = useState("school");
  const [city, setCity] = useState("");
  const [stateName, setStateName] = useState("");
  const [contactPerson, setContactPerson] = useState("");
  const [coordinator, setCoordinator] = useState("");
  const [editingConfiguration, setEditingConfiguration] = useState<Record<string, unknown>>({});

  const fillForm = (row: any, mode: "create" | "edit" | "view") => {
    setViewMode(mode === "view");
    setEditingId(mode === "create" ? null : row.id);
    setName(row?.name ?? "");
    setCode(row?.code ?? "");
    setStatus(row?.status ?? "active");
    setType(institutionType(row) ?? "school");
    setCity(row?.city ?? "");
    setStateName(row?.state ?? "");
    setContactPerson(row?.configuration?.contact_person ?? row?.configuration?.contact_name ?? "");
    setCoordinator(row?.configuration?.coordinator ?? "");
    setEditingConfiguration(row?.configuration ?? {});
    setOpen(true);
  };

  const buildConfiguration = () => {
    const configuration: Record<string, unknown> = { ...editingConfiguration };
    if (type) configuration.institution_type = type;
    else delete configuration.institution_type;
    if (contactPerson.trim()) configuration.contact_person = contactPerson.trim();
    else delete configuration.contact_person;
    if (coordinator.trim()) configuration.coordinator = coordinator.trim();
    else delete configuration.coordinator;
    return configuration;
  };

  const createMutate = useMutation({
    mutationFn: () =>
      api.createSchool({
        name,
        code,
        city: city.trim() || undefined,
        state: stateName.trim() || undefined,
        configuration: buildConfiguration(),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["schools"] });
      setOpen(false);
      toast.success("Institution created");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to create institution"),
  });

  const updateMutate = useMutation({
    mutationFn: () =>
      api.updateSchool(editingId as string, {
        name,
        code,
        status,
        city: city.trim() || undefined,
        state: stateName.trim() || undefined,
        configuration: buildConfiguration(),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["schools"] });
      setOpen(false);
      toast.success("Institution updated");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to update institution"),
  });

  const archiveMutate = useMutation({
    mutationFn: (id: string) => api.archiveSchool(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["schools"] });
      toast.success("Institution archived");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to archive institution"),
  });

  const allRows = data?.data ?? [];
  const rows = allRows.map((i) => ({ ...i }));

  const exportCsv = () => {
    const header = ["Code", "Name", "Type", "City / State", "Contact Person", "Coordinator", "Status"];
    const lines = rows.map((row: any) =>
      [
        row.code || "-",
        row.name,
        institutionType(row) ?? "-",
        [row.city, row.state].filter(Boolean).join(" / ") || "-",
        row.configuration?.contact_person ?? row.configuration?.contact_name ?? "-",
        row.configuration?.coordinator ?? "-",
        row.status,
      ]
        .map(csvEscape)
        .join(","),
    );
    const blob = new Blob([[header.join(","), ...lines].join("\n")], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "institutions.csv";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const columns: DataTableColumn<any>[] = [
    { id: "code", isRowHeader: true, header: "Code", cell: (row: any) => row.code || <span className="text-text-tertiary">-</span> },
    {
      id: "name",
      header: "Name",
      cell: (row: any) => (
        <button
          type="button"
          onClick={() => fillForm(row, "view")}
          className="text-body-2-medium text-accent-600 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-border-focus-ring rounded-sm"
        >
          {row.name}
        </button>
      ),
    },
    { id: "type", header: "Type", cell: (row: any) => <TypeBadge type={institutionType(row)} /> },
    {
      id: "city_state",
      header: "City / State",
      cell: (row: any) =>
        [row.city, row.state].filter(Boolean).join(" / ") || <span className="text-text-tertiary">-</span>,
    },
    {
      id: "contact_person",
      header: "Contact Person",
      cell: (row: any) =>
        row.configuration?.contact_person ??
        row.configuration?.contact_name ?? <span className="text-text-tertiary">-</span>,
    },
    {
      id: "coordinator",
      header: "Coordinator",
      cell: (row: any) =>
        row.configuration?.coordinator ?? <span className="text-text-tertiary">-</span>,
    },
    {
      id: "status",
      header: "Status",
      cell: (row: any) => (
        <StatusBadge tone={STATUS_TONE[row.status] ?? "neutral"}>
          {row.status.charAt(0).toUpperCase() + row.status.slice(1)}
        </StatusBadge>
      ),
    },
    {
      id: "actions",
      header: "Actions",
      cell: (row: any) => (
        <div className="flex items-center justify-end gap-1">
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolInstitutionsView} fallback={null}>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiEyeLine}
              aria-label={`View ${row.name}`}
              onClick={() => fillForm(row, "view")}
            />
          </PermissionGate>
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolAcademicStructureView} fallback={null}>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiStackLine}
              aria-label="Academic structure"
              onClick={() => {
                window.location.assign("/my-work/classes-sections");
              }}
            />
          </PermissionGate>
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolInstitutionsUpdate} fallback={null}>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiEditLine}
              aria-label={`Edit ${row.name}`}
              onClick={() => fillForm(row, "edit")}
            />
          </PermissionGate>
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolInstitutionsArchive} fallback={null}>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiDeleteBinLine}
              aria-label={`Archive ${row.name}`}
              className="text-text-error-primary"
              onClick={() => {
                if (window.confirm("Archive this institution?")) archiveMutate.mutate(row.id);
              }}
            />
          </PermissionGate>
        </div>
      ),
    },
  ];

  const pageButtonClass = (active: boolean, disabled: boolean) =>
    cx(
      "flex h-9 min-w-9 items-center justify-center rounded-lg border px-2 text-body-2-medium outline-none transition-colors",
      "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
      active
        ? "border-accent-600 bg-accent-800 text-text-white"
        : "border-border-button-default bg-background-primary-default text-text-secondary hover:bg-background-secondary-hover",
      disabled && "cursor-not-allowed opacity-40 hover:bg-background-primary-default",
    );

  return (
    <SectionCard className="p-5">
      <div className="flex flex-col gap-4">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-title-3-semibold text-text-primary">
            <RiBuilding2Line className="size-5 text-accent-600" aria-hidden />
            Institutions
          </h2>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="small" leadingIcon={RiFileExcel2Line} onClick={exportCsv}>
              Export
            </Button>
            <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolInstitutionsCreate} fallback={null}>
              <Button
                variant="primary"
                size="small"
                leadingIcon={RiAddLine}
                onClick={() => fillForm(null, "create")}
              >
                Add Institution
              </Button>
            </PermissionGate>
          </div>
        </div>

        {/* Toolbar */}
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
                <SelectItem key={count} id={String(count)}>
                  {count}
                </SelectItem>
              ))}
            </Select>
            <span className="text-body-2-regular text-text-secondary">entries per page</span>
          </div>
          <div className="w-full sm:w-64">
            <Input
              value={search}
              onChange={(value: string) => {
                setSearch(value);
                setPage(1);
              }}
              placeholder="Search institutions..."
              aria-label="Search institutions"
            />
          </div>
        </div>

        {/* Table */}
        {isLoading ? (
          <div className="flex h-64 items-center justify-center text-body-regular text-text-tertiary">
            Loading…
          </div>
        ) : (
          <DataTable flush
            aria-label="Institutions"
            columns={columns}
            rows={rows}
            rowId={(row: any) => row.id}
            empty={<EmptyState title="No institutions" body="Create your first institution." />}
          />
        )}

        {/* Footer pagination */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-body-2-regular text-text-secondary">
            {total === 0
              ? "Showing 0 of 0 entries"
              : `Showing ${(page - 1) * perPage + 1} to ${Math.min(page * perPage, total)} of ${total} entries`}
          </p>
          <nav aria-label="Institutions pages" className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="First page"
              className={pageButtonClass(false, page <= 1)}
              disabled={page <= 1}
              onClick={() => setPage(1)}
            >
              «
            </button>
            <button
              type="button"
              aria-label="Previous page"
              className={pageButtonClass(false, page <= 1)}
              disabled={page <= 1}
              onClick={() => setPage((current) => Math.max(current - 1, 1))}
            >
              ‹
            </button>
            <span aria-current="page" className={pageButtonClass(true, false)}>
              {page}
            </span>
            <button
              type="button"
              aria-label="Next page"
              className={pageButtonClass(false, page >= totalPages)}
              disabled={page >= totalPages}
              onClick={() => setPage((current) => Math.min(current + 1, totalPages))}
            >
              ›
            </button>
            <button
              type="button"
              aria-label="Last page"
              className={pageButtonClass(false, page >= totalPages)}
              disabled={page >= totalPages}
              onClick={() => setPage(totalPages)}
            >
              »
            </button>
          </nav>
        </div>
      </div>

      <Modal isOpen={open} onOpenChange={setOpen}>
        <ModalHeader title={viewMode ? "View Institution" : editingId ? "Edit Institution" : "Add Institution"}>
            <div className="space-y-4">
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Name</label>
                <Input
                  value={name}
                  onChange={(value: string) => setName(value)}
                  isDisabled={viewMode || Boolean(editingId)}
                />
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Code</label>
                <Input
                  value={code}
                  onChange={(value: string) => setCode(value)}
                  isDisabled={viewMode || Boolean(editingId)}
                />
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Type</label>
                  <Select
                    selectedKey={type}
                    onSelectionChange={(key) => setType(key as string)}
                    className="w-full"
                    isDisabled={viewMode}
                  >
                    <SelectItem id="school">School</SelectItem>
                    <SelectItem id="college">College</SelectItem>
                    <SelectItem id="academy">Academy</SelectItem>
                  </Select>
                </div>
                <div>
                  <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Status</label>
                  <Select
                    selectedKey={status}
                    onSelectionChange={(key) => setStatus(key as string)}
                    className="w-full"
                    isDisabled={viewMode}
                  >
                    <SelectItem id="active">Active</SelectItem>
                    <SelectItem id="suspended">Suspended</SelectItem>
                  </Select>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-caption-1-semibold text-text-tertiary">City</label>
                  <Input value={city} onChange={(value: string) => setCity(value)} isDisabled={viewMode} />
                </div>
                <div>
                  <label className="mb-1 block text-caption-1-semibold text-text-tertiary">State</label>
                  <Input
                    value={stateName}
                    onChange={(value: string) => setStateName(value)}
                    isDisabled={viewMode}
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-caption-1-semibold text-text-tertiary">
                    Contact Person
                  </label>
                  <Input
                    value={contactPerson}
                    onChange={(value: string) => setContactPerson(value)}
                    isDisabled={viewMode}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Coordinator</label>
                  <Input
                    value={coordinator}
                    onChange={(value: string) => setCoordinator(value)}
                    isDisabled={viewMode}
                  />
                </div>
              </div>
            </div>
        </ModalHeader>
        <ModalFooter>
          <Button variant="ghost" size="small" onClick={() => setOpen(false)}>
            {viewMode ? "Close" : "Cancel"}
          </Button>
          {!viewMode && (
            <Button
              variant="primary"
              size="small"
              onClick={() => {
                if (editingId) {
                  updateMutate.mutate();
                } else {
                  createMutate.mutate();
                }
              }}
            >
              {editingId ? "Save Changes" : "Add Institution"}
            </Button>
          )}
        </ModalFooter>
      </Modal>
    </SectionCard>
  );
}
