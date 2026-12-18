"use client";
import { useAuth } from "@/stores/auth-store";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  RiAddLine,
  RiBankLine,
  RiBook2Line,
  RiBuilding2Line,
  RiCalendarLine,
  RiDeleteBinLine,
  RiEditLine,
  RiGridLine,
  RiLinksLine,
  RiMedalLine,
  RiStackLine,
  RiTeamLine,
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
import { useClasses } from "@workspace/api-client/hooks";
import { useSchoolOptions } from "@/lib/use-school-options";
import { api } from "@workspace/api-client/client";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { cx } from "@workspace/ui/utils/cx";

type StructureTab = "school" | "college" | "academy";
type SubTab = "classes" | "sections" | "departments" | "semesters" | "courses" | "batches";

const TYPE_TABS: { id: StructureTab; label: string; icon: typeof RiBuilding2Line }[] = [
  { id: "school", label: "School", icon: RiBuilding2Line },
  { id: "college", label: "College", icon: RiBankLine },
  { id: "academy", label: "Academy", icon: RiMedalLine },
];

function SubPill({
  active,
  icon: Icon,
  children,
  onClick,
}: {
  active: boolean;
  icon: typeof RiStackLine;
  children: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cx(
        "flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-body-2-medium outline-none transition-colors",
        "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
        active
          ? "bg-accent-800 text-text-white"
          : "border border-border-button-default bg-background-primary-default text-text-secondary hover:bg-background-secondary-hover",
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      {children}
    </button>
  );
}

function MasterEmpty({
  icon: Icon,
  title,
  body,
}: {
  icon: typeof RiBankLine;
  title: string;
  body: string;
}) {
  return (
    <SectionCard className="p-10">
      <div className="flex flex-col items-center gap-2 text-center">
        <Icon className="size-12 text-text-tertiary" aria-hidden />
        <p className="text-title-3-semibold text-text-primary">{title}</p>
        <p className="max-w-md text-body-regular text-text-secondary">{body}</p>
      </div>
    </SectionCard>
  );
}

export function ClassesSectionsView() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const user = useAuth((state) => state.user);

  const [typeTab, setTypeTab] = useState<StructureTab>("school");
  const [subTab, setSubTab] = useState<SubTab>("classes");

  const { data: schoolsData } = useSchoolOptions();
  const schools = schoolsData?.data ?? [];
  const [institutionId, setInstitutionId] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!institutionId && schools.length > 0) setInstitutionId(schools[0].id);
  }, [institutionId, schools]);

  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);
  const [search, setSearch] = useState("");

  // Classes for the selected institution (paged master list + full list
  // for the section/class pickers).
  const { data: classesData, isLoading: classesLoading } = useClasses({
    institution_id: institutionId,
    page,
    per_page: perPage,
  });
  const { data: allClassesData } = useClasses({
    institution_id: institutionId,
    per_page: 100,
  });
  const allClasses = allClassesData?.data ?? [];

  const [selectedClassId, setSelectedClassId] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (allClasses.length > 0 && !allClasses.some((klass) => klass.id === selectedClassId)) {
      setSelectedClassId(allClasses[0].id);
    }
  }, [allClasses, selectedClassId]);

  const { data: sectionsData, isLoading: sectionsLoading } = useQuery({
    queryKey: ["sections", selectedClassId, page, perPage],
    queryFn: () =>
      api.sections({ class_id: selectedClassId as string, page, per_page: perPage }),
    enabled: Boolean(selectedClassId),
  });

  // Add-class form (left card)
  const [className, setClassName] = useState("");
  const [classCode, setClassCode] = useState("");
  const [classLevel, setClassLevel] = useState("0");

  // Add-section form (left card)
  const [sectionName, setSectionName] = useState("");
  const [sectionCode, setSectionCode] = useState("");

  // Edit modal
  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [editName, setEditName] = useState("");
  const [editCode, setEditCode] = useState("");
  const [editLevel, setEditLevel] = useState("0");
  const [editStatus, setEditStatus] = useState("active");

  const invalidateClasses = () => queryClient.invalidateQueries({ queryKey: ["classes"] });
  const invalidateSections = () => queryClient.invalidateQueries({ queryKey: ["sections"] });

  const createClassMutate = useMutation({
    mutationFn: () =>
      api.createClass(institutionId as string, {
        name: className.trim(),
        code: classCode.trim() || className.trim().toUpperCase().replaceAll(" ", "-"),
        level: parseInt(classLevel) || 0,
        is_active: true,
      }),
    onSuccess: () => {
      invalidateClasses();
      setClassName("");
      setClassCode("");
      setClassLevel("0");
      toast.success("Class added");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to add class"),
  });

  const createSectionMutate = useMutation({
    mutationFn: () =>
      api.createSection(selectedClassId as string, {
        name: sectionName.trim(),
        code: sectionCode.trim() || sectionName.trim().toUpperCase().replaceAll(" ", "-"),
        is_active: true,
      }),
    onSuccess: () => {
      invalidateSections();
      setSectionName("");
      setSectionCode("");
      toast.success("Section added");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to add section"),
  });

  const updateClassMutate = useMutation({
    mutationFn: (variables: { id: string; body: Parameters<typeof api.updateClass>[1] }) =>
      api.updateClass(variables.id, variables.body),
    onSuccess: () => {
      invalidateClasses();
      setEditOpen(false);
      toast.success("Class updated");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to update class"),
  });

  const updateSectionMutate = useMutation({
    mutationFn: (variables: { id: string; body: Parameters<typeof api.updateSection>[1] }) =>
      api.updateSection(variables.id, variables.body),
    onSuccess: () => {
      invalidateSections();
      setEditOpen(false);
      toast.success("Section updated");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to update section"),
  });

  const isClasses = subTab === "classes";
  const masterData = isClasses ? classesData : sectionsData;
  const masterTotal = masterData?.meta?.total ?? 0;
  const totalPages = Math.max(Math.ceil(masterTotal / perPage), 1);
  const masterLoading = isClasses ? classesLoading : sectionsLoading;

  const needle = search.trim().toLowerCase();
  const allMasterRows = (masterData?.data ?? []).map((row: any) => ({ ...row }));
  const rows = needle
    ? allMasterRows.filter(
        (row: any) =>
          String(row.name ?? "").toLowerCase().includes(needle) ||
          String(row.code ?? "").toLowerCase().includes(needle),
      )
    : allMasterRows;

  const openEdit = (row: any) => {
    setEditing(row);
    setEditName(row.name ?? "");
    setEditCode(row.code ?? "");
    setEditLevel(String(row.level ?? 0));
    setEditStatus(row.is_active ? "active" : "inactive");
    setEditOpen(true);
  };

  const saveEdit = () => {
    if (!editing) return;
    if (isClasses) {
      updateClassMutate.mutate({
        id: editing.id,
        body: {
          name: editName.trim(),
          code: editCode.trim(),
          level: parseInt(editLevel) || 0,
          is_active: editStatus === "active",
        },
      });
    } else {
      updateSectionMutate.mutate({
        id: editing.id,
        body: {
          name: editName.trim(),
          code: editCode.trim(),
          is_active: editStatus === "active",
        },
      });
    }
  };

  const deactivate = (row: any) => {
    if (!window.confirm("Deactivate this record?")) return;
    if (isClasses) {
      updateClassMutate.mutate({ id: row.id, body: { is_active: false } });
    } else {
      updateSectionMutate.mutate({ id: row.id, body: { is_active: false } });
    }
  };

  const classColumns: DataTableColumn<any>[] = [
    { id: "name", isRowHeader: true, header: "Name", cell: (row: any) => <span className="font-medium text-text-primary">{row.name}</span> },
    { id: "order", header: "Order", cell: (row: any) => row.level },
    {
      id: "status",
      header: "Status",
      cell: (row: any) => (
        <StatusBadge tone={row.is_active ? "success" : "neutral"}>
          {row.is_active ? "Active" : "Inactive"}
        </StatusBadge>
      ),
    },
    {
      id: "actions",
      header: "Actions",
      cell: (row: any) => (
        <div className="flex items-center justify-end gap-1">
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolAcademicStructureManage} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiEditLine} aria-label={`Edit ${row.name}`} onClick={() => openEdit(row)} />
          </PermissionGate>
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolAcademicStructureManage} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiDeleteBinLine} aria-label={`Deactivate ${row.name}`} className="text-text-error-primary" onClick={() => deactivate(row)} />
          </PermissionGate>
        </div>
      ),
    },
  ];

  const sectionColumns: DataTableColumn<any>[] = [
    { id: "name", isRowHeader: true, header: "Name", cell: (row: any) => <span className="font-medium text-text-primary">{row.name}</span> },
    {
      id: "code",
      header: "Code",
      cell: (row: any) => row.code || <span className="text-text-tertiary">-</span>,
    },
    {
      id: "status",
      header: "Status",
      cell: (row: any) => (
        <StatusBadge tone={row.is_active ? "success" : "neutral"}>
          {row.is_active ? "Active" : "Inactive"}
        </StatusBadge>
      ),
    },
    {
      id: "actions",
      header: "Actions",
      cell: (row: any) => (
        <div className="flex items-center justify-end gap-1">
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolAcademicStructureManage} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiEditLine} aria-label={`Edit ${row.name}`} onClick={() => openEdit(row)} />
          </PermissionGate>
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolAcademicStructureManage} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiDeleteBinLine} aria-label={`Deactivate ${row.name}`} className="text-text-error-primary" onClick={() => deactivate(row)} />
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

  const switchType = (next: StructureTab) => {
    setTypeTab(next);
    setSubTab(next === "school" ? "classes" : next === "college" ? "departments" : "courses");
    setPage(1);
    setSearch("");
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Institution-type tabs */}
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-separator-border">
        <div role="tablist" aria-label="Institution type" className="flex items-center gap-6">
          {TYPE_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = typeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => switchType(tab.id)}
                className={cx(
                  "-mb-px flex items-center gap-1.5 border-b-2 pb-2 text-body-medium outline-none transition-colors",
                  "focus-visible:ring-2 focus-visible:ring-border-focus-ring rounded-sm",
                  active
                    ? "border-accent-600 text-accent-600"
                    : "border-transparent text-text-secondary hover:text-text-primary",
                )}
              >
                <Icon className="size-4 shrink-0" aria-hidden />
                {tab.label}
              </button>
            );
          })}
        </div>
        <Button
          variant="primary"
          size="small"
          leadingIcon={RiLinksLine}
          className="mb-2"
          onClick={() => router.push("/my-work/institutions")}
        >
          Assign to Institutions
        </Button>
      </div>

      {typeTab === "school" && (
        <>
          {/* Sub-tabs */}
          <div role="tablist" aria-label="School structure" className="flex flex-wrap items-center gap-2">
            <SubPill active={subTab === "classes"} icon={RiStackLine} onClick={() => { setSubTab("classes"); setPage(1); }}>
              Classes
            </SubPill>
            <SubPill active={subTab === "sections"} icon={RiGridLine} onClick={() => { setSubTab("sections"); setPage(1); }}>
              Sections
            </SubPill>
          </div>

          <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[380px_1fr]">
            {/* Add form card */}
            <SectionCard className="p-5">
              {isClasses ? (
                <div className="flex flex-col gap-4">
                  <h3 className="flex items-center gap-1.5 text-title-3-semibold text-text-primary">
                    <RiAddLine className="size-4" aria-hidden /> Add Class
                  </h3>
                  <div>
                    <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Institution</label>
                    <Select
                      selectedKey={institutionId ?? ""}
                      onSelectionChange={(key) => {
                        setInstitutionId(key ? String(key) : undefined);
                        setPage(1);
                      }}
                      className="w-full"
                    >
                      {schools.map((school) => (
                        <SelectItem key={school.id} id={school.id}>
                          {school.name}
                        </SelectItem>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Class Name *</label>
                    <Input value={className} onChange={(value: string) => setClassName(value)} placeholder="e.g. Class 6" />
                  </div>
                  <div>
                    <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Display Order</label>
                    <Input value={classLevel} onChange={(value: string) => setClassLevel(value)} type="number" />
                  </div>
                  <div>
                    <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Code</label>
                    <Input value={classCode} onChange={(value: string) => setClassCode(value)} placeholder="e.g. CLS-6" />
                  </div>
                  <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolAcademicStructureManage} fallback={null}>
                    <Button
                      variant="primary"
                      className="w-full"
                      disabled={!institutionId || !className.trim() || createClassMutate.isPending}
                      onClick={() => createClassMutate.mutate()}
                    >
                      Add Class
                    </Button>
                  </PermissionGate>
                </div>
              ) : (
                <div className="flex flex-col gap-4">
                  <h3 className="flex items-center gap-1.5 text-title-3-semibold text-text-primary">
                    <RiAddLine className="size-4" aria-hidden /> Add Section
                  </h3>
                  <div>
                    <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Class *</label>
                    <Select
                      selectedKey={selectedClassId ?? ""}
                      onSelectionChange={(key) => {
                        setSelectedClassId(key ? String(key) : undefined);
                        setPage(1);
                      }}
                      className="w-full"
                    >
                      {allClasses.map((klass) => (
                        <SelectItem key={klass.id} id={klass.id}>
                          {klass.name}
                        </SelectItem>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Section Name *</label>
                    <Input value={sectionName} onChange={(value: string) => setSectionName(value)} placeholder="e.g. Section A" />
                  </div>
                  <div>
                    <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Code</label>
                    <Input value={sectionCode} onChange={(value: string) => setSectionCode(value)} placeholder="e.g. A" />
                  </div>
                  <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolAcademicStructureManage} fallback={null}>
                    <Button
                      variant="primary"
                      className="w-full"
                      disabled={!selectedClassId || !sectionName.trim() || createSectionMutate.isPending}
                      onClick={() => createSectionMutate.mutate()}
                    >
                      Add Section
                    </Button>
                  </PermissionGate>
                </div>
              )}
            </SectionCard>

            {/* Master table card */}
            <SectionCard className="p-5">
              <div className="flex flex-col gap-4">
                <h3 className="flex items-center gap-2 text-title-3-semibold text-text-primary">
                  {isClasses ? (
                    <RiStackLine className="size-5 text-accent-600" aria-hidden />
                  ) : (
                    <RiGridLine className="size-5 text-accent-600" aria-hidden />
                  )}
                  {isClasses ? "Class Master" : "Section Master"}
                </h3>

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
                      placeholder="Search..."
                      aria-label={isClasses ? "Search classes" : "Search sections"}
                    />
                  </div>
                </div>

                {masterLoading ? (
                  <div className="flex h-64 items-center justify-center text-body-regular text-text-tertiary">
                    Loading…
                  </div>
                ) : (
                  <DataTable flush
                    aria-label={isClasses ? "Class Master" : "Section Master"}
                    columns={isClasses ? classColumns : sectionColumns}
                    rows={rows}
                    rowId={(row: any) => row.id}
                    empty={
                      <EmptyState
                        title={isClasses ? "No classes yet" : "No sections yet"}
                        body={isClasses ? "Add your first class." : "Add your first section."}
                      />
                    }
                  />
                )}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-body-2-regular text-text-secondary">
                    {masterTotal === 0
                      ? "Showing 0 of 0 entries"
                      : `Showing ${(page - 1) * perPage + 1} to ${Math.min(page * perPage, masterTotal)} of ${masterTotal} entries`}
                  </p>
                  <nav aria-label="Master list pages" className="flex items-center gap-1.5">
                    <button type="button" aria-label="First page" className={pageButtonClass(false, page <= 1)} disabled={page <= 1} onClick={() => setPage(1)}>
                      «
                    </button>
                    <button type="button" aria-label="Previous page" className={pageButtonClass(false, page <= 1)} disabled={page <= 1} onClick={() => setPage((c) => Math.max(c - 1, 1))}>
                      ‹
                    </button>
                    <span aria-current="page" className={pageButtonClass(true, false)}>
                      {page}
                    </span>
                    <button type="button" aria-label="Next page" className={pageButtonClass(false, page >= totalPages)} disabled={page >= totalPages} onClick={() => setPage((c) => Math.min(c + 1, totalPages))}>
                      ›
                    </button>
                    <button type="button" aria-label="Last page" className={pageButtonClass(false, page >= totalPages)} disabled={page >= totalPages} onClick={() => setPage(totalPages)}>
                      »
                    </button>
                  </nav>
                </div>
              </div>
            </SectionCard>
          </div>
        </>
      )}

      {typeTab === "college" && (
        <>
          <div role="tablist" aria-label="College structure" className="flex flex-wrap items-center gap-2">
            <SubPill active={subTab === "departments"} icon={RiBankLine} onClick={() => setSubTab("departments")}>
              Departments & Programs
            </SubPill>
            <SubPill active={subTab === "semesters"} icon={RiCalendarLine} onClick={() => setSubTab("semesters")}>
              Semesters
            </SubPill>
          </div>
          <MasterEmpty
            icon={RiBankLine}
            title={subTab === "departments" ? "Departments & Programs aren't set up yet" : "Semesters aren't set up yet"}
            body="College structure (departments, programs, and semesters) is not part of this workspace's data model yet. School classes and sections are fully available under the School tab."
          />
        </>
      )}

      {typeTab === "academy" && (
        <>
          <div role="tablist" aria-label="Academy structure" className="flex flex-wrap items-center gap-2">
            <SubPill active={subTab === "courses"} icon={RiBook2Line} onClick={() => setSubTab("courses")}>
              Courses
            </SubPill>
            <SubPill active={subTab === "batches"} icon={RiTeamLine} onClick={() => setSubTab("batches")}>
              Batches
            </SubPill>
          </div>
          <MasterEmpty
            icon={RiBook2Line}
            title={subTab === "courses" ? "No courses yet" : "Batches aren't set up yet"}
            body="Academy courses and batches are not part of this workspace's data model yet. School classes and sections are fully available under the School tab."
          />
        </>
      )}

      {/* Edit modal */}
      <Modal isOpen={editOpen} onOpenChange={setEditOpen}>
        <ModalHeader title={isClasses ? "Edit Class" : "Edit Section"}>
          <div className="space-y-4">
            <div>
              <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Name</label>
              <Input value={editName} onChange={(value: string) => setEditName(value)} />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Code</label>
                <Input value={editCode} onChange={(value: string) => setEditCode(value)} />
              </div>
              {isClasses && (
                <div>
                  <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Display Order</label>
                  <Input value={editLevel} onChange={(value: string) => setEditLevel(value)} type="number" />
                </div>
              )}
            </div>
            <div>
              <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Status</label>
              <Select selectedKey={editStatus} onSelectionChange={(key) => setEditStatus(key as string)} className="w-full">
                <SelectItem id="active">Active</SelectItem>
                <SelectItem id="inactive">Inactive</SelectItem>
              </Select>
            </div>
          </div>
        </ModalHeader>
        <ModalFooter>
          <Button variant="ghost" size="small" onClick={() => setEditOpen(false)}>
            Cancel
          </Button>
          <Button variant="primary" size="small" onClick={saveEdit}>
            Save Changes
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}
