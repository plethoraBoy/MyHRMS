"use client";
import { useAuth } from "@/stores/auth-store";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useDebouncedValue } from "@/lib/use-debounced-value";

import {
  RiAddLine,
  RiCloseLine,
  RiDeleteBinLine,
  RiEditLine,
  RiEyeLine,
  RiFileExcel2Line,
  RiFilter3Line,
  RiGraduationCapLine,
  RiListOrdered,
  RiUploadLine,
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
import { useStudents } from "@workspace/api-client/hooks";
import { useSchoolOptions } from "@/lib/use-school-options";
import { api } from "@workspace/api-client/client";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { cx } from "@workspace/ui/utils/cx";

const STATUS_TONE: Record<string, "success" | "warning" | "danger" | "info" | "neutral"> = {
  active: "success",
  archived: "neutral",
  graduated: "neutral",
  withdrawn: "danger",
};

function csvEscape(value: unknown): string {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function downloadCsv(filename: string, lines: string[]) {
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

const emptyForm = {
  studentId: "",
  firstName: "",
  middleName: "",
  lastName: "",
  gender: "",
  dateOfBirth: "",
  admissionDate: "",
  institutionId: "",
  classId: "",
  sectionId: "",
  yearId: "",
  guardianName: "",
  guardianPhone: "",
  guardianEmail: "",
  medicalAlerts: "",
  status: "active",
};

export function StudentsView() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const user = useAuth((state) => state.user);

  const { data: schoolsData } = useSchoolOptions();
  const schools = schoolsData?.data ?? [];

  // Draft filter selections (committed on Apply) vs applied server filters.
  const [draftInstitutionId, setDraftInstitutionId] = useState<string | undefined>(undefined);
  const [draftYearId, setDraftYearId] = useState<string | undefined>(undefined);
  const [draftClassId, setDraftClassId] = useState<string | undefined>(undefined);
  const [draftSectionId, setDraftSectionId] = useState<string | undefined>(undefined);
  const [draftGender, setDraftGender] = useState("all");
  const [draftStatus, setDraftStatus] = useState("all");
  const [appliedInstitutionId, setAppliedInstitutionId] = useState<string | undefined>(undefined);
  const [appliedYearId, setAppliedYearId] = useState<string | undefined>(undefined);
  const [appliedClassId, setAppliedClassId] = useState<string | undefined>(undefined);
  const [appliedSectionId, setAppliedSectionId] = useState<string | undefined>(undefined);
  const [appliedGender, setAppliedGender] = useState("all");

  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search);

  const { data, isLoading } = useStudents({
    page,
    per_page: perPage,
    institution_id: appliedInstitutionId,
    class_id: appliedClassId,
    section_id: appliedSectionId,
    academic_year_id: appliedYearId,
    gender: appliedGender === "all" ? undefined : appliedGender,
    status: draftStatus === "all" ? undefined : draftStatus,
    search: debouncedSearch.trim() || undefined,
  });
  const { data: allStudentsData } = useStudents({ per_page: 1 });
  const registeredTotal = allStudentsData?.meta?.total ?? data?.meta?.total ?? 0;
  const filteredTotal = data?.meta?.total ?? 0;
  const totalPages = Math.max(Math.ceil(filteredTotal / perPage), 1);

  // Filter option lists (scoped by the draft institution / class).
  const { data: draftYearsData } = useQuery({
    queryKey: ["academic-years", draftInstitutionId],
    queryFn: () =>
      api.academicYears({ institution_id: draftInstitutionId as string, per_page: 100 }),
    enabled: Boolean(draftInstitutionId),
  });
  const { data: draftClassesData } = useQuery({
    queryKey: ["classes", draftInstitutionId],
    queryFn: () =>
      api.classes({ institution_id: draftInstitutionId as string, per_page: 100 }),
    enabled: Boolean(draftInstitutionId),
  });
  const { data: draftSectionsData } = useQuery({
    queryKey: ["sections", draftClassId],
    queryFn: () => api.sections({ class_id: draftClassId as string, per_page: 100 }),
    enabled: Boolean(draftClassId),
  });
  const academicYears = draftYearsData?.data ?? [];
  const filterClasses = draftClassesData?.data ?? [];
  const filterSections = draftSectionsData?.data ?? [];

  // Default the academic year filter to the institution's active year.
  useEffect(() => {
    if (draftInstitutionId && !draftYearId && academicYears.length > 0) {
      const active = academicYears.find((year) => year.is_active) ?? academicYears[0];
      setDraftYearId(active.id);
    }
  }, [draftInstitutionId, draftYearId, academicYears]);

  const schoolNameById = useMemo(
    () => new Map(schools.map((school) => [school.id, school.name])),
    [schools],
  );
  const classNameById = useMemo(
    () => new Map(filterClasses.map((klass) => [klass.id, klass.name])),
    [filterClasses],
  );
  const sectionNameById = useMemo(
    () => new Map(filterSections.map((section) => [section.id, section.name])),
    [filterSections],
  );

  const rows = (data?.data ?? []).map((student) => ({ ...student }));

  const applyFilters = () => {
    setAppliedInstitutionId(draftInstitutionId);
    setAppliedYearId(draftYearId);
    setAppliedClassId(draftClassId);
    setAppliedSectionId(draftSectionId);
    setAppliedGender(draftGender);
    setPage(1);
  };

  const clearFilters = () => {
    setDraftInstitutionId(undefined);
    setDraftYearId(undefined);
    setDraftClassId(undefined);
    setDraftSectionId(undefined);
    setDraftGender("all");
    setDraftStatus("all");
    setAppliedInstitutionId(undefined);
    setAppliedYearId(undefined);
    setAppliedClassId(undefined);
    setAppliedSectionId(undefined);
    setAppliedGender("all");
    setSearch("");
    setPage(1);
  };

  // Create / edit modal
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const setField = (key: keyof typeof emptyForm, value: string) =>
    setForm((current) => ({ ...current, [key]: value }));

  const { data: formYearsData } = useQuery({
    queryKey: ["academic-years", form.institutionId],
    queryFn: () =>
      api.academicYears({ institution_id: form.institutionId, per_page: 100 }),
    enabled: Boolean(form.institutionId),
  });
  const { data: formClassesData } = useQuery({
    queryKey: ["classes", form.institutionId],
    queryFn: () => api.classes({ institution_id: form.institutionId, per_page: 100 }),
    enabled: Boolean(form.institutionId),
  });
  const { data: formSectionsData } = useQuery({
    queryKey: ["sections", form.classId],
    queryFn: () => api.sections({ class_id: form.classId, per_page: 100 }),
    enabled: Boolean(form.classId),
  });

  const openCreate = () => {
    setEditingId(null);
    setForm({ ...emptyForm, institutionId: appliedInstitutionId ?? "" });
    setOpen(true);
  };

  const openEdit = (row: any) => {
    setEditingId(row.id);
    setForm({
      studentId: row.student_id ?? "",
      firstName: row.first_name ?? "",
      middleName: row.middle_name ?? "",
      lastName: row.last_name ?? "",
      gender: row.gender ?? "",
      dateOfBirth: row.date_of_birth ?? "",
      admissionDate: row.admission_date ?? "",
      institutionId: row.institution_id ?? "",
      classId: row.class_id ?? "",
      sectionId: row.section_id ?? "",
      yearId: row.academic_year_id ?? "",
      guardianName: row.guardian_primary_name ?? "",
      guardianPhone: row.guardian_primary_phone ?? "",
      guardianEmail: row.guardian_primary_email ?? "",
      medicalAlerts: row.medical_alerts ?? "",
      status: row.status ?? "active",
    });
    setOpen(true);
  };

  const invalidateStudents = () =>
    queryClient.invalidateQueries({ queryKey: ["students"] });

  const saveMutate = useMutation({
    mutationFn: () => {
      const body = {
        student_id: form.studentId.trim(),
        first_name: form.firstName.trim(),
        middle_name: form.middleName.trim() || undefined,
        last_name: form.lastName.trim(),
        gender: form.gender || undefined,
        date_of_birth: form.dateOfBirth || undefined,
        admission_date: form.admissionDate || undefined,
        institution_id: form.institutionId || undefined,
        class_id: form.classId || undefined,
        section_id: form.sectionId || undefined,
        academic_year_id: form.yearId || undefined,
        guardian_primary_name: form.guardianName.trim() || undefined,
        guardian_primary_phone: form.guardianPhone.trim() || undefined,
        guardian_primary_email: form.guardianEmail.trim() || undefined,
        medical_alerts: form.medicalAlerts.trim() || undefined,
      };
      return editingId ? api.updateStudent(editingId, body) : api.createStudent(body);
    },
    onSuccess: () => {
      invalidateStudents();
      setOpen(false);
      toast.success(editingId ? "Student updated" : "Student created");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to save student"),
  });

  const archiveMutate = useMutation({
    mutationFn: (id: string) => api.archiveStudent(id),
    onSuccess: () => {
      invalidateStudents();
      toast.success("Student archived");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to archive student"),
  });

  const downloadTemplate = () => {
    downloadCsv("student-template.csv", [
      "student_id,first_name,middle_name,last_name,gender,date_of_birth,admission_date,institution_code,class_name,section_name",
      "STU001,First,Middle,Last,male,2012-01-15,2026-06-01,,Class 6,Section A",
    ]);
    toast.success("CSV template downloaded");
  };

  const downloadRollNumbers = () => {
    const counters = new Map<string, number>();
    const lines = [
      "student_id,name,institution,class,section,roll_number",
      ...rows.map((row: any) => {
        const group = `${row.class_id ?? ""}|${row.section_id ?? ""}`;
        const roll = (counters.get(group) ?? 0) + 1;
        counters.set(group, roll);
        return [
          csvEscape(row.student_id),
          csvEscape(`${row.first_name} ${row.last_name}`.trim()),
          csvEscape(row.institution_id ? (schoolNameById.get(row.institution_id) ?? "") : ""),
          csvEscape(row.class_id ? (classNameById.get(row.class_id) ?? "") : ""),
          csvEscape(row.section_id ? (sectionNameById.get(row.section_id) ?? "") : ""),
          String(roll),
        ].join(",");
      }),
    ];
    downloadCsv("bulk-roll-numbers.csv", lines);
    toast.success("Roll numbers generated for the current page (CSV download)");
  };

  const columns: DataTableColumn<any>[] = [
    {
      id: "student_id", isRowHeader: true,
      header: "Stu. ID",
      cell: (row: any) => row.student_id || <span className="text-text-tertiary">-</span>,
    },
    {
      id: "name",
      header: "Name",
      cell: (row: any) => (
        <button
          type="button"
          onClick={() => router.push(`/my-work/students/${row.id}`)}
          className="rounded-sm text-body-2-medium text-accent-600 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-border-focus-ring"
        >
          {`${row.first_name} ${row.last_name}`.trim()}
        </button>
      ),
    },
    {
      id: "institution",
      header: "Institution",
      cell: (row: any) =>
        row.institution_id ? (
          (schoolNameById.get(row.institution_id) ?? <span className="text-text-tertiary">-</span>)
        ) : (
          <span className="text-text-tertiary">-</span>
        ),
    },
    {
      id: "class",
      header: "Class / Program / Batch",
      cell: (row: any) =>
        row.class_id ? (
          (classNameById.get(row.class_id) ?? <span className="text-text-tertiary">-</span>)
        ) : (
          <span className="text-text-tertiary">-</span>
        ),
    },
    {
      id: "section",
      header: "Section / Semester",
      cell: (row: any) =>
        row.section_id ? (
          (sectionNameById.get(row.section_id) ?? <span className="text-text-tertiary">-</span>)
        ) : (
          <span className="text-text-tertiary">-</span>
        ),
    },
    {
      id: "roll",
      header: "Roll",
      cell: () => <span className="text-text-tertiary">-</span>,
    },
    { id: "gender", header: "Gender", cell: (row: any) => row.gender || <span className="text-text-tertiary">-</span> },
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
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolStudentsView} fallback={null}>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiEyeLine}
              aria-label={`View ${row.first_name} ${row.last_name}`}
              onClick={() => router.push(`/my-work/students/${row.id}`)}
            />
          </PermissionGate>
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolStudentsUpdate} fallback={null}>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiEditLine}
              aria-label={`Edit ${row.first_name} ${row.last_name}`}
              onClick={() => openEdit(row)}
            />
          </PermissionGate>
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolStudentsArchive} fallback={null}>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiDeleteBinLine}
              aria-label={`Archive ${row.first_name} ${row.last_name}`}
              className="text-text-error-primary"
              onClick={() => {
                if (window.confirm("Archive this student?")) archiveMutate.mutate(row.id);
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
        ? "border-accent-600 bg-accent-600 text-text-white"
        : "border-border-button-default bg-background-primary-default text-text-secondary hover:bg-background-secondary-hover",
      disabled && "cursor-not-allowed opacity-40 hover:bg-background-primary-default",
    );

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-title-2-semibold text-text-primary">
            <RiGraduationCapLine className="size-6 text-accent-600" aria-hidden />
            Students
          </h1>
          <p className="mt-1 text-body-2-regular text-text-secondary">
            {registeredTotal.toLocaleString()} total students registered · showing{" "}
            {filteredTotal.toLocaleString()} filtered
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="small" leadingIcon={RiListOrdered} onClick={downloadRollNumbers}>
            Bulk Roll Numbers
          </Button>
          <Button variant="secondary" size="small" leadingIcon={RiFileExcel2Line} onClick={downloadTemplate}>
            CSV Template
          </Button>
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolStudentsImport} fallback={null}>
            <Button
              variant="secondary"
              size="small"
              leadingIcon={RiUploadLine}
              onClick={() => router.push("/my-work/students/import")}
            >
              Bulk Import
            </Button>
          </PermissionGate>
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolStudentsCreate} fallback={null}>
            <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openCreate}>
              Add Student
            </Button>
          </PermissionGate>
        </div>
      </div>

      {/* Filters */}
      <SectionCard className="p-4 sm:p-5">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
          <div>
            <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Institution</label>
            <Select
              aria-label="Institution"
              selectedKey={draftInstitutionId ?? "all"}
              onSelectionChange={(key) => {
                setDraftInstitutionId(key && String(key) !== "all" ? String(key) : undefined);
                setDraftYearId(undefined);
                setDraftClassId(undefined);
                setDraftSectionId(undefined);
              }}
              className="w-full"
            >
              <SelectItem id="all">All Institutions</SelectItem>
              {schools.map((school) => (
                <SelectItem key={school.id} id={school.id}>
                  {school.name}
                </SelectItem>
              ))}
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Academic Year</label>
            <Select
              aria-label="Academic Year"
              selectedKey={draftYearId ?? "all"}
              onSelectionChange={(key) =>
                setDraftYearId(key && String(key) !== "all" ? String(key) : undefined)
              }
              className="w-full"
            >
              <SelectItem id="all">All Years</SelectItem>
              {academicYears.map((year) => (
                <SelectItem key={year.id} id={year.id}>
                  {year.name}
                </SelectItem>
              ))}
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Class</label>
            <Select
              aria-label="Class"
              selectedKey={draftClassId ?? "all"}
              onSelectionChange={(key) => {
                setDraftClassId(key && String(key) !== "all" ? String(key) : undefined);
                setDraftSectionId(undefined);
              }}
              className="w-full"
            >
              <SelectItem id="all">All Classes</SelectItem>
              {filterClasses.map((klass) => (
                <SelectItem key={klass.id} id={klass.id}>
                  {klass.name}
                </SelectItem>
              ))}
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Section</label>
            <Select
              aria-label="Section"
              selectedKey={draftSectionId ?? "all"}
              onSelectionChange={(key) =>
                setDraftSectionId(key && String(key) !== "all" ? String(key) : undefined)
              }
              className="w-full"
            >
              <SelectItem id="all">All Sections</SelectItem>
              {filterSections.map((section) => (
                <SelectItem key={section.id} id={section.id}>
                  {section.name}
                </SelectItem>
              ))}
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Gender</label>
            <Select
              aria-label="Gender"
              selectedKey={draftGender}
              onSelectionChange={(key) => setDraftGender(key ? String(key) : "all")}
              className="w-full"
            >
              <SelectItem id="all">All</SelectItem>
              <SelectItem id="male">Male</SelectItem>
              <SelectItem id="female">Female</SelectItem>
              <SelectItem id="other">Other</SelectItem>
              <SelectItem id="prefer_not_to_say">Prefer not to say</SelectItem>
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Status</label>
            <Select
              aria-label="Status"
              selectedKey={draftStatus}
              onSelectionChange={(key) => setDraftStatus(key ? String(key) : "all")}
              className="w-full"
            >
              <SelectItem id="all">All</SelectItem>
              <SelectItem id="active">Active</SelectItem>
              <SelectItem id="archived">Archived</SelectItem>
              <SelectItem id="graduated">Graduated</SelectItem>
              <SelectItem id="withdrawn">Withdrawn</SelectItem>
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Search</label>
            <Input
              value={search}
              onChange={(value: string) => {
                setSearch(value);
                setPage(1);
              }}
              placeholder="Name / ID / Roll No"
              aria-label="Search students by name, ID, or roll number"
            />
          </div>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <Button
            variant="primary"
            size="xs"
            iconOnly
            leadingIcon={RiFilter3Line}
            aria-label="Apply filters"
            onClick={applyFilters}
          />
          <Button
            variant="secondary"
            size="xs"
            iconOnly
            leadingIcon={RiCloseLine}
            aria-label="Clear filters"
            onClick={clearFilters}
          />
        </div>
      </SectionCard>

      {/* Table card */}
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
                placeholder="Search students..."
                aria-label="Search students"
              />
            </div>
          </div>

          {isLoading ? (
            <div className="flex h-64 items-center justify-center text-body-regular text-text-tertiary">
              Loading…
            </div>
          ) : (
            <DataTable flush
              aria-label="Students"
              columns={columns}
              rows={rows}
              rowId={(row: any) => row.id}
              empty={<EmptyState title="No students" body="Register your first student." />}
            />
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-body-2-regular text-text-secondary">
              {filteredTotal === 0
                ? "Showing 0 of 0 entries"
                : `Showing ${(page - 1) * perPage + 1} to ${Math.min(page * perPage, filteredTotal)} of ${filteredTotal} entries`}
            </p>
            <nav aria-label="Students pages" className="flex items-center gap-1.5">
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

      {/* Create / edit modal */}
      <Modal isOpen={open} onOpenChange={setOpen}>
        <ModalHeader title={editingId ? "Edit Student" : "Add Student"}>
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Student ID *</label>
                <Input value={form.studentId} onChange={(v: string) => setField("studentId", v)} isDisabled={Boolean(editingId)} />
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Gender</label>
                <Select selectedKey={form.gender} onSelectionChange={(key) => setField("gender", key ? String(key) : "")} className="w-full">
                  <SelectItem id="">—</SelectItem>
                  <SelectItem id="male">Male</SelectItem>
                  <SelectItem id="female">Female</SelectItem>
                  <SelectItem id="other">Other</SelectItem>
                  <SelectItem id="prefer_not_to_say">Prefer not to say</SelectItem>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">First Name *</label>
                <Input value={form.firstName} onChange={(v: string) => setField("firstName", v)} />
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Middle Name</label>
                <Input value={form.middleName} onChange={(v: string) => setField("middleName", v)} />
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Last Name *</label>
                <Input value={form.lastName} onChange={(v: string) => setField("lastName", v)} />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Institution</label>
                <Select
                  selectedKey={form.institutionId}
                  onSelectionChange={(key) => {
                    setField("institutionId", key ? String(key) : "");
                    setField("yearId", "");
                    setField("classId", "");
                    setField("sectionId", "");
                  }}
                  className="w-full"
                >
                  <SelectItem id="">—</SelectItem>
                  {schools.map((school) => (
                    <SelectItem key={school.id} id={school.id}>
                      {school.name}
                    </SelectItem>
                  ))}
                </Select>
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Academic Year</label>
                <Select selectedKey={form.yearId} onSelectionChange={(key) => setField("yearId", key ? String(key) : "")} className="w-full">
                  <SelectItem id="">—</SelectItem>
                  {(formYearsData?.data ?? []).map((year) => (
                    <SelectItem key={year.id} id={year.id}>
                      {year.name}
                    </SelectItem>
                  ))}
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Class</label>
                <Select
                  selectedKey={form.classId}
                  onSelectionChange={(key) => {
                    setField("classId", key ? String(key) : "");
                    setField("sectionId", "");
                  }}
                  className="w-full"
                >
                  <SelectItem id="">—</SelectItem>
                  {(formClassesData?.data ?? []).map((klass) => (
                    <SelectItem key={klass.id} id={klass.id}>
                      {klass.name}
                    </SelectItem>
                  ))}
                </Select>
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Section</label>
                <Select selectedKey={form.sectionId} onSelectionChange={(key) => setField("sectionId", key ? String(key) : "")} className="w-full">
                  <SelectItem id="">—</SelectItem>
                  {(formSectionsData?.data ?? []).map((section) => (
                    <SelectItem key={section.id} id={section.id}>
                      {section.name}
                    </SelectItem>
                  ))}
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Date of Birth</label>
                <Input value={form.dateOfBirth} onChange={(v: string) => setField("dateOfBirth", v)} type="date" />
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Admission Date</label>
                <Input value={form.admissionDate} onChange={(v: string) => setField("admissionDate", v)} type="date" />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Guardian Name</label>
                <Input value={form.guardianName} onChange={(v: string) => setField("guardianName", v)} />
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Guardian Phone</label>
                <Input value={form.guardianPhone} onChange={(v: string) => setField("guardianPhone", v)} />
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Guardian Email</label>
                <Input value={form.guardianEmail} onChange={(v: string) => setField("guardianEmail", v)} />
              </div>
            </div>
            {editingId && (
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Status</label>
                <Select selectedKey={form.status} onSelectionChange={(key) => setField("status", key ? String(key) : "active")} className="w-full">
                  <SelectItem id="active">Active</SelectItem>
                  <SelectItem id="archived">Archived</SelectItem>
                  <SelectItem id="graduated">Graduated</SelectItem>
                  <SelectItem id="withdrawn">Withdrawn</SelectItem>
                </Select>
              </div>
            )}
          </div>
        </ModalHeader>
        <ModalFooter>
          <Button variant="ghost" size="small" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="small"
            disabled={
              !form.studentId.trim() ||
              !form.firstName.trim() ||
              !form.lastName.trim() ||
              saveMutate.isPending
            }
            onClick={() => saveMutate.mutate()}
          >
            {editingId ? "Save Changes" : "Add Student"}
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}
