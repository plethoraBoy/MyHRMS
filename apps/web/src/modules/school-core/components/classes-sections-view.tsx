"use client";
import { useAuth } from "@/stores/auth-store";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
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

import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { Pagination } from "@workspace/ui/components/base/pagination/pagination";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@workspace/ui/components/base/modal/modal";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Tabs, Tab, TabList } from "@workspace/ui/components/base/tabs/tabs";
import { PillTab, PillTabList } from "@workspace/ui/components/base/tabs/pill-tab";
import { PermissionGate } from "@workspace/ui/components/patterns/permission-gate";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { useClasses } from "@workspace/api-client/hooks";
import { useSchoolOptions } from "@/lib/use-school-options";
import { api } from "@workspace/api-client/client";
import { toast } from "@workspace/ui/components/base/toast/toast";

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
    <PillTab variant="gray" icon={Icon} isSelected={active} onSelect={onClick}>
      {children}
    </PillTab>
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
    <SectionCard bodyClassName="p-0">
      <EmptyState icon={Icon} title={title} body={body} />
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
  const { data: classesData, isLoading: classesLoading, isError: classesError, refetch: refetchClasses } = useClasses({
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

  const { data: sectionsData, isLoading: sectionsLoading, isError: sectionsError, refetch: refetchSections } = useQuery({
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
  const masterError = isClasses ? classesError : sectionsError;
  const refetchMaster = isClasses ? refetchClasses : refetchSections;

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

  const permissions = user?.permissions ?? [];

  const classColumns: DataTableColumn<any>[] = [
    { id: "name", isRowHeader: true, header: "Name", cell: (row: any) => <span className="font-medium text-text-primary">{row.name}</span> },
    { id: "code", header: "Code", cell: (row: any) => row.code || <span className="text-text-tertiary">–</span> },
    { id: "order", header: "Order", cell: (row: any) => <span className="tabular-nums text-text-secondary">{row.level}</span> },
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
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolAcademicStructureManage} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiEditLine} aria-label={`Edit ${row.name}`} title={`Edit ${row.name}`} onClick={() => openEdit(row)} />
          </PermissionGate>
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolAcademicStructureManage} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiDeleteBinLine} aria-label={`Deactivate ${row.name}`} title={`Deactivate ${row.name}`} className="text-text-error-primary" onClick={() => deactivate(row)} />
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
      cell: (row: any) => row.code || <span className="text-text-tertiary">–</span>,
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
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolAcademicStructureManage} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiEditLine} aria-label={`Edit ${row.name}`} title={`Edit ${row.name}`} onClick={() => openEdit(row)} />
          </PermissionGate>
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolAcademicStructureManage} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiDeleteBinLine} aria-label={`Deactivate ${row.name}`} title={`Deactivate ${row.name}`} className="text-text-error-primary" onClick={() => deactivate(row)} />
          </PermissionGate>
        </div>
      ),
    },
  ];

  const switchType = (next: StructureTab) => {
    setTypeTab(next);
    setSubTab(next === "school" ? "classes" : next === "college" ? "departments" : "courses");
    setPage(1);
    setSearch("");
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Classes & sections"
        description="Class and section masters for each institution."
        actions={
          <Button
            variant="secondary"
            size="small"
            leadingIcon={RiLinksLine}
            onClick={() => router.push("/my-work/institutions")}
          >
            Assign to institutions
          </Button>
        }
      />

      <Tabs
        selectedKey={typeTab}
        onSelectionChange={(key) => switchType(String(key) as StructureTab)}
        aria-label="Institution type"
      >
        <TabList>
          {TYPE_TABS.map((tab) => (
            <Tab key={tab.id} id={tab.id} icon={tab.icon}>
              {tab.label}
            </Tab>
          ))}
        </TabList>
      </Tabs>

      {typeTab === "school" && (
        <>
          <PillTabList aria-label="School structure" className="self-start">
            <SubPill active={subTab === "classes"} icon={RiStackLine} onClick={() => { setSubTab("classes"); setPage(1); }}>
              Classes
            </SubPill>
            <SubPill active={subTab === "sections"} icon={RiGridLine} onClick={() => { setSubTab("sections"); setPage(1); }}>
              Sections
            </SubPill>
          </PillTabList>

          <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[380px_1fr]">
            {/* Add form card */}
            <SectionCard
              title={isClasses ? "Add class" : "Add section"}
              description={
                isClasses
                  ? "Classes are the year groups students are enrolled in."
                  : "Sections split a class into smaller groups."
              }
              bodyClassName="p-5"
            >
              {isClasses ? (
                <div className="flex flex-col gap-4">
                  <Select
                    label="Institution"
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
                  <Input label="Class name" isRequired value={className} onChange={(value: string) => setClassName(value)} placeholder="e.g. Class 6" />
                  <Input label="Display order" value={classLevel} onChange={(value: string) => setClassLevel(value)} type="number" />
                  <Input label="Code" value={classCode} onChange={(value: string) => setClassCode(value)} placeholder="e.g. CLS-6" hint="Generated from the name when left blank." />
                  <PermissionGate permissions={permissions} require={PERMISSIONS.schoolAcademicStructureManage} fallback={null}>
                    <Button
                      variant="primary"
                      className="w-full"
                      disabled={!institutionId || !className.trim() || createClassMutate.isPending}
                      onClick={() => createClassMutate.mutate()}
                    >
                      Add class
                    </Button>
                  </PermissionGate>
                </div>
              ) : (
                <div className="flex flex-col gap-4">
                  <Select
                    label="Class"
                    isRequired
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
                  <Input label="Section name" isRequired value={sectionName} onChange={(value: string) => setSectionName(value)} placeholder="e.g. Section A" />
                  <Input label="Code" value={sectionCode} onChange={(value: string) => setSectionCode(value)} placeholder="e.g. A" hint="Generated from the name when left blank." />
                  <PermissionGate permissions={permissions} require={PERMISSIONS.schoolAcademicStructureManage} fallback={null}>
                    <Button
                      variant="primary"
                      className="w-full"
                      disabled={!selectedClassId || !sectionName.trim() || createSectionMutate.isPending}
                      onClick={() => createSectionMutate.mutate()}
                    >
                      Add section
                    </Button>
                  </PermissionGate>
                </div>
              )}
            </SectionCard>

            {/* Master table card */}
            <SectionCard
              title={isClasses ? "Class master" : "Section master"}
              description={
                isClasses
                  ? "Every class in the selected institution."
                  : "Sections in the selected class."
              }
              bodyClassName="p-5"
            >
              <DataTable
                flush
                aria-label={isClasses ? "Class master" : "Section master"}
                columns={isClasses ? classColumns : sectionColumns}
                rows={rows}
                rowId={(row: any) => row.id}
                isLoading={masterLoading}
                onResetFilters={search ? () => setSearch("") : undefined}
                filtersActive={search.trim() !== ""}
                toolbar={
                  <>
                    <div className="w-full sm:w-56">
                      <Input
                        value={search}
                        onChange={(value: string) => {
                          setSearch(value);
                          setPage(1);
                        }}
                        placeholder="Search by name or code"
                        aria-label={isClasses ? "Search classes" : "Search sections"}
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
                  masterError ? (
                    <ErrorState
                      title={`Could not load ${isClasses ? "classes" : "sections"}`}
                      message={`The ${isClasses ? "classes" : "sections"} request failed. Check your connection and try again.`}
                      retry={
                        <Button variant="secondary" size="small" onClick={() => void refetchMaster()}>
                          Try again
                        </Button>
                      }
                    />
                  ) : undefined
                }
                empty={
                  <EmptyState
                    icon={isClasses ? RiStackLine : RiGridLine}
                    title={
                      search
                        ? `No ${isClasses ? "classes" : "sections"} match your search`
                        : isClasses
                          ? "No classes yet"
                          : selectedClassId
                            ? "No sections yet"
                            : "Choose a class first"
                    }
                    body={
                      search
                        ? "Try a different search term, or clear the search."
                        : isClasses
                          ? "Use the form on the left to add your first class."
                          : selectedClassId
                            ? "Use the form on the left to add the first section to this class."
                            : "Sections belong to a class. Add or pick a class to continue."
                    }
                    action={
                      search ? (
                        <Button variant="secondary" size="small" onClick={() => setSearch("")}>
                          Clear search
                        </Button>
                      ) : undefined
                    }
                  />
                }
                footer={
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-body-2-regular text-text-secondary">
                      {masterTotal === 0
                        ? "Showing 0 of 0"
                        : `Showing ${(page - 1) * perPage + 1} to ${Math.min(page * perPage, masterTotal)} of ${masterTotal}`}
                    </p>
                    <Pagination aria-label="Master list pages" page={page} totalPages={totalPages} onChange={setPage} className="w-auto" />
                  </div>
                }
              />
            </SectionCard>
          </div>
        </>
      )}

      {typeTab === "college" && (
        <>
          <PillTabList aria-label="College structure" className="self-start">
            <SubPill active={subTab === "departments"} icon={RiBankLine} onClick={() => setSubTab("departments")}>
              Departments & programs
            </SubPill>
            <SubPill active={subTab === "semesters"} icon={RiCalendarLine} onClick={() => setSubTab("semesters")}>
              Semesters
            </SubPill>
          </PillTabList>
          <MasterEmpty
            icon={RiBankLine}
            title={subTab === "departments" ? "Departments & programs aren't set up yet" : "Semesters aren't set up yet"}
            body="College structure (departments, programs, and semesters) is not part of this workspace's data model yet. School classes and sections are fully available under the School tab."
          />
        </>
      )}

      {typeTab === "academy" && (
        <>
          <PillTabList aria-label="Academy structure" className="self-start">
            <SubPill active={subTab === "courses"} icon={RiBook2Line} onClick={() => setSubTab("courses")}>
              Courses
            </SubPill>
            <SubPill active={subTab === "batches"} icon={RiTeamLine} onClick={() => setSubTab("batches")}>
              Batches
            </SubPill>
          </PillTabList>
          <MasterEmpty
            icon={RiBook2Line}
            title={subTab === "courses" ? "No courses yet" : "Batches aren't set up yet"}
            body="Academy courses and batches are not part of this workspace's data model yet. School classes and sections are fully available under the School tab."
          />
        </>
      )}

      {/* Edit modal */}
      <Modal isOpen={editOpen} onOpenChange={setEditOpen}>
        <ModalHeader
          title={isClasses ? "Edit class" : "Edit section"}
          description="Rename the record, fix its code, or take it out of use."
        />
        <ModalBody className="flex flex-col gap-4 py-2">
          <Input label="Name" value={editName} onChange={(value: string) => setEditName(value)} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Code" value={editCode} onChange={(value: string) => setEditCode(value)} />
            {isClasses && (
              <Input label="Display order" value={editLevel} onChange={(value: string) => setEditLevel(value)} type="number" />
            )}
          </div>
          <Select label="Status" selectedKey={editStatus} onSelectionChange={(key) => setEditStatus(key as string)} className="w-full">
            <SelectItem id="active">Active</SelectItem>
            <SelectItem id="inactive">Inactive</SelectItem>
          </Select>
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" size="small" onClick={() => setEditOpen(false)}>
            Cancel
          </Button>
          <Button variant="primary" size="small" onClick={saveEdit} disabled={!editName.trim()}>
            Save changes
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}
