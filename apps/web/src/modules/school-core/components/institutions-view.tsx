"use client";
import { useAuth } from "@/stores/auth-store";

import { useState } from "react";
import { useRouter } from "next/navigation";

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

import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { Pagination } from "@workspace/ui/components/base/pagination/pagination";
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader } from "@workspace/ui/components/base/drawer/drawer";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { LinkButton } from "@workspace/ui/components/base/buttons/link-button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Chip } from "@workspace/ui/components/base/badges/chip";
import { PermissionGate } from "@workspace/ui/components/patterns/permission-gate";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { useSchools } from "@workspace/api-client/hooks";
import { api } from "@workspace/api-client/client";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useDebouncedValue } from "@/lib/use-debounced-value";

const STATUS_TONE: Record<string, "success" | "warning" | "danger" | "info" | "neutral"> = {
  active: "success",
  suspended: "warning",
  archived: "neutral",
};

type InstitutionType = "school" | "college" | "academy";

const TYPE_META: Record<InstitutionType, { label: string; icon: typeof RiBuilding2Line }> = {
  school: { label: "School", icon: RiBuilding2Line },
  college: { label: "College", icon: RiBankLine },
  academy: { label: "Academy", icon: RiMedalLine },
};

function institutionType(row: any): InstitutionType | undefined {
  const raw = String(row?.configuration?.institution_type ?? row?.configuration?.type ?? "").toLowerCase();
  return raw === "school" || raw === "college" || raw === "academy" ? raw : undefined;
}

function TypeBadge({ type }: { type?: InstitutionType }) {
  if (!type) return <span className="text-text-tertiary">–</span>;
  const meta = TYPE_META[type];
  const Icon = meta.icon;
  return (
    <Chip variant="caption" color="soft">
      <Icon className="me-1 size-3.5" aria-hidden />
      {meta.label}
    </Chip>
  );
}

function csvEscape(value: unknown): string {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function InstitutionsView() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const user = useAuth((state) => state.user);
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search);
  const { data, isLoading, isError, refetch } = useSchools({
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

  const permissions = user?.permissions ?? [];
  const canCreate = permissions.includes(PERMISSIONS.schoolInstitutionsCreate);

  const columns: DataTableColumn<any>[] = [
    {
      id: "name",
      isRowHeader: true,
      header: "Institution",
      cell: (row: any) => (
        <div className="min-w-0">
          <LinkButton variant="primary" size="small" onClick={() => fillForm(row, "view")}>
            {row.name}
          </LinkButton>
          <p className="font-mono text-caption-1-regular text-text-tertiary">
            {row.code || "No code"}
          </p>
        </div>
      ),
    },
    { id: "type", header: "Type", cell: (row: any) => <TypeBadge type={institutionType(row)} /> },
    {
      id: "city_state",
      header: "Location",
      cell: (row: any) =>
        [row.city, row.state].filter(Boolean).join(", ") || <span className="text-text-tertiary">–</span>,
    },
    {
      id: "contacts",
      header: "Contacts",
      cell: (row: any) => {
        const contact = row.configuration?.contact_person ?? row.configuration?.contact_name;
        const coordinatorName = row.configuration?.coordinator;
        if (!contact && !coordinatorName) return <span className="text-text-tertiary">–</span>;
        return (
          <div className="min-w-0">
            <p className="truncate text-text-primary">{contact ?? "No contact person"}</p>
            {coordinatorName ? (
              <p className="truncate text-caption-1-regular text-text-tertiary">
                Coordinator: {coordinatorName}
              </p>
            ) : null}
          </div>
        );
      },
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
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolInstitutionsView} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiEyeLine} aria-label={`View ${row.name}`} title={`View ${row.name}`} onClick={() => fillForm(row, "view")} />
          </PermissionGate>
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolAcademicStructureView} fallback={null}>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiStackLine}
              aria-label="Academic structure"
              title="Academic structure"
              onClick={() => {
                router.push("/my-work/classes-sections");
              }}
            />
          </PermissionGate>
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolInstitutionsUpdate} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiEditLine} aria-label={`Edit ${row.name}`} title={`Edit ${row.name}`} onClick={() => fillForm(row, "edit")} />
          </PermissionGate>
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolInstitutionsArchive} fallback={null}>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiDeleteBinLine}
              aria-label={`Archive ${row.name}`}
              title={`Archive ${row.name}`}
              onClick={() => {
                if (window.confirm("Archive this institution?")) archiveMutate.mutate(row.id);
              }}
            />
          </PermissionGate>
        </div>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Institutions"
        description="Schools, colleges and academies in this workspace."
        actions={
          <>
            <Button variant="secondary" size="small" leadingIcon={RiFileExcel2Line} onClick={exportCsv} disabled={rows.length === 0}>
              Export
            </Button>
            <PermissionGate permissions={permissions} require={PERMISSIONS.schoolInstitutionsCreate} fallback={null}>
              <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={() => fillForm(null, "create")}>
                Add institution
              </Button>
            </PermissionGate>
          </>
        }
      />

      <DataTable
        aria-label="Institutions"
        columns={columns}
        rows={rows}
        rowId={(row: any) => row.id}
        isLoading={isLoading}
        onResetFilters={search ? () => setSearch("") : undefined}
        filtersActive={search.trim() !== ""}
        toolbar={
          <>
            <div className="w-full sm:w-64">
              <Input
                value={search}
                onChange={(value: string) => {
                  setSearch(value);
                  setPage(1);
                }}
                placeholder="Search institutions"
                aria-label="Search institutions"
              />
            </div>
            <span className="ms-auto flex items-center gap-2">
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
              <span className="hidden text-body-2-regular text-text-secondary sm:inline">per page</span>
            </span>
          </>
        }
        error={
          isError ? (
            <ErrorState
              title="Could not load institutions"
              message="The institutions request failed. Check your connection and try again."
              retry={
                <Button variant="secondary" size="small" onClick={() => void refetch()}>
                  Try again
                </Button>
              }
            />
          ) : undefined
        }
        empty={
          <EmptyState
            icon={RiBuilding2Line}
            title={search ? "No institutions match your search" : "No institutions yet"}
            body={
              search
                ? "Try a different search term, or clear the search."
                : "Add the first school, college or academy to start setting up classes and students."
            }
            action={
              search ? (
                <Button variant="secondary" size="small" onClick={() => setSearch("")}>
                  Clear search
                </Button>
              ) : canCreate ? (
                <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={() => fillForm(null, "create")}>
                  Add institution
                </Button>
              ) : undefined
            }
          />
        }
        footer={
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-body-2-regular text-text-secondary">
              {total === 0
                ? "Showing 0 of 0"
                : `Showing ${(page - 1) * perPage + 1} to ${Math.min(page * perPage, total)} of ${total}`}
            </p>
            <Pagination aria-label="Institutions pages" page={page} totalPages={totalPages} onChange={setPage} className="w-auto" />
          </div>
        }
      />

      <Drawer size="lg" isOpen={open} onOpenChange={setOpen}>
        <DrawerHeader
          title={viewMode ? "Institution details" : editingId ? "Edit institution" : "Add institution"}
          description={
            viewMode
              ? "Read-only overview of this institution."
              : "Name and code identify the institution; type and contacts show up in reports."
          }
        />
        <DrawerBody className="flex flex-col gap-4 py-2">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Name" value={name} onChange={(value: string) => setName(value)} isDisabled={viewMode || Boolean(editingId)} />
            <Input label="Code" value={code} onChange={(value: string) => setCode(value)} isDisabled={viewMode || Boolean(editingId)} />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Select label="Type" selectedKey={type} onSelectionChange={(key) => setType(key as string)} className="w-full" isDisabled={viewMode}>
              <SelectItem id="school">School</SelectItem>
              <SelectItem id="college">College</SelectItem>
              <SelectItem id="academy">Academy</SelectItem>
            </Select>
            <Select label="Status" selectedKey={status} onSelectionChange={(key) => setStatus(key as string)} className="w-full" isDisabled={viewMode}>
              <SelectItem id="active">Active</SelectItem>
              <SelectItem id="suspended">Suspended</SelectItem>
            </Select>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="City" value={city} onChange={(value: string) => setCity(value)} isDisabled={viewMode} />
            <Input label="State" value={stateName} onChange={(value: string) => setStateName(value)} isDisabled={viewMode} />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Contact person" value={contactPerson} onChange={(value: string) => setContactPerson(value)} isDisabled={viewMode} />
            <Input label="Coordinator" value={coordinator} onChange={(value: string) => setCoordinator(value)} isDisabled={viewMode} />
          </div>
        </DrawerBody>
        <DrawerFooter>
          <Button variant="ghost" size="small" onClick={() => setOpen(false)}>
            {viewMode ? "Close" : "Cancel"}
          </Button>
          {!viewMode && (
            <Button
              variant="primary"
              size="small"
              disabled={createMutate.isPending || updateMutate.isPending}
              onClick={() => {
                if (editingId) {
                  updateMutate.mutate();
                } else {
                  createMutate.mutate();
                }
              }}
            >
              {editingId ? "Save changes" : "Add institution"}
            </Button>
          )}
        </DrawerFooter>
      </Drawer>
    </div>
  );
}
