"use client";
import { useAuth } from "@/stores/auth-store";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  RiAddLine,
  RiCloseLine,
  RiDownloadLine,
  RiEditLine,
  RiEyeLine,
  RiFilePdf2Line,
  RiFilter3Line,
  RiHeartPulseLine,
  RiSendPlaneLine,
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
import { formatDate } from "@workspace/shared/format";
import { PERMISSIONS } from "@workspace/shared/permissions";
import {
  useHealthAssessments,
  useHealthCamps,
  useSchools,
  useStudents,
} from "@workspace/api-client/hooks";
import { useSchoolOptions } from "@/lib/use-school-options";
import { api } from "@workspace/api-client/client";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { cx } from "@workspace/ui/utils/cx";

function csvEscape(value: unknown): string {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function measurement(results: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = results[key];
    if (value !== undefined && value !== null && value !== "") return String(value);
  }
  return "";
}

function heightOf(row: any): string {
  const raw = measurement(row.results ?? {}, "height_cm", "height");
  const value = Number(raw);
  return raw && !Number.isNaN(value) ? `${value.toFixed(2)} cm` : "-";
}

function weightOf(row: any): string {
  const raw = measurement(row.results ?? {}, "weight_kg", "weight");
  const value = Number(raw);
  return raw && !Number.isNaN(value) ? `${value.toFixed(2)} kg` : "-";
}

function bmiOf(row: any): string {
  const stored = measurement(row.results ?? {}, "bmi");
  if (stored && !Number.isNaN(Number(stored))) return Number(stored).toFixed(2);
  const heightCm = Number(measurement(row.results ?? {}, "height_cm", "height"));
  const weightKg = Number(measurement(row.results ?? {}, "weight_kg", "weight"));
  if (heightCm > 0 && weightKg > 0) {
    return (weightKg / (heightCm / 100) ** 2).toFixed(2);
  }
  return "-";
}

export function HealthAssessmentsView() {
  const queryClient = useQueryClient();
  const user = useAuth((state) => state.user);
  const { data: studentsData } = useStudents({ per_page: 100 });
  const { data: schoolsData } = useSchoolOptions();
  const { data: campsData } = useHealthCamps({ per_page: 100 });
  const { data: templatesData } = useQuery({
    queryKey: ["assessment-templates"],
    queryFn: () => api.assessmentTemplates(),
  });

  const schools = schoolsData?.data ?? [];
  const students = studentsData?.data ?? [];
  const camps = campsData?.data ?? [];

  const [draftInstitutionId, setDraftInstitutionId] = useState<string | undefined>(undefined);
  const [draftYearId, setDraftYearId] = useState<string | undefined>(undefined);
  const [draftCampId, setDraftCampId] = useState<string | undefined>(undefined);
  const [appliedInstitutionId, setAppliedInstitutionId] = useState<string | undefined>(undefined);
  const [appliedYearId, setAppliedYearId] = useState<string | undefined>(undefined);
  const [appliedCampId, setAppliedCampId] = useState<string | undefined>(undefined);

  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);
  const [search, setSearch] = useState("");

  const { data: draftYearsData } = useQuery({
    queryKey: ["academic-years", draftInstitutionId],
    queryFn: () =>
      api.academicYears({ institution_id: draftInstitutionId as string, per_page: 100 }),
    enabled: Boolean(draftInstitutionId),
  });
  const { data: appliedClassesData } = useQuery({
    queryKey: ["classes", appliedInstitutionId],
    queryFn: () =>
      api.classes({ institution_id: appliedInstitutionId as string, per_page: 100 }),
    enabled: Boolean(appliedInstitutionId),
  });

  const { data, isLoading } = useHealthAssessments({
    page,
    per_page: perPage,
    institution_id: appliedInstitutionId,
    academic_year_id: appliedYearId,
  });

  const studentById = useMemo(
    () => new Map(students.map((student) => [student.id, student])),
    [students],
  );
  const campById = useMemo(() => new Map(camps.map((camp) => [camp.id, camp])), [camps]);
  const classNameById = useMemo(
    () => new Map((appliedClassesData?.data ?? []).map((klass) => [klass.id, klass.name])),
    [appliedClassesData],
  );

  const campNameOf = (row: any): string => {
    const results = row.results ?? {};
    if (results.camp_name) return String(results.camp_name);
    if (results.camp_id && campById.get(String(results.camp_id))) {
      return campById.get(String(results.camp_id))?.name ?? "-";
    }
    return "-";
  };

  // Institution/year filtering is server-side; camp + text search filter
  // the current server page (assessments have no camp link in the schema).
  const pageRows = data?.data ?? [];
  const campFiltered = appliedCampId
    ? pageRows.filter((row: any) => {
        const camp = campById.get(appliedCampId);
        const results = row.results ?? {};
        return (
          String(results.camp_id ?? "") === appliedCampId ||
          (camp ? String(results.camp_name ?? "") === camp.name : false)
        );
      })
    : pageRows;
  const needle = search.trim().toLowerCase();
  const rows = needle
    ? campFiltered.filter((row: any) => {
        const student = studentById.get(row.student_id_ref);
        const name = student ? `${student.first_name} ${student.last_name}` : "";
        return (
          name.toLowerCase().includes(needle) ||
          student?.student_id.toLowerCase().includes(needle)
        );
      })
    : campFiltered;
  const serverTotal = data?.meta?.total ?? rows.length;
  const total = appliedCampId || needle ? rows.length : serverTotal;
  const totalPages = Math.max(Math.ceil(serverTotal / perPage), 1);

  const applyFilters = () => {
    setAppliedInstitutionId(draftInstitutionId);
    setAppliedYearId(draftYearId);
    setAppliedCampId(draftCampId);
    setPage(1);
  };
  const clearFilters = () => {
    setDraftInstitutionId(undefined);
    setDraftYearId(undefined);
    setDraftCampId(undefined);
    setAppliedInstitutionId(undefined);
    setAppliedYearId(undefined);
    setAppliedCampId(undefined);
    setSearch("");
    setPage(1);
  };

  // Create / edit / view modal
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState(false);
  const [viewing, setViewing] = useState<any>(null);
  const [studentId, setStudentId] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [templateVersion, setTemplateVersion] = useState("1");
  const [assessorName, setAssessorName] = useState("");
  const [assessmentDate, setAssessmentDate] = useState("");
  const [heightCm, setHeightCm] = useState("");
  const [weightKg, setWeightKg] = useState("");
  const [observations, setObservations] = useState("");
  const [referral, setReferral] = useState("");
  const [status, setStatus] = useState("draft");
  const [followUp, setFollowUp] = useState("no");

  const computedBmi = () => {
    const height = Number(heightCm);
    const weight = Number(weightKg);
    if (height > 0 && weight > 0) return (weight / (height / 100) ** 2).toFixed(2);
    return "";
  };

  const openCreate = () => {
    setEditingId(null);
    setViewMode(false);
    setViewing(null);
    setStudentId("");
    setTemplateId("");
    setTemplateVersion("1");
    setAssessorName("");
    setAssessmentDate(new Date().toISOString().slice(0, 10));
    setHeightCm("");
    setWeightKg("");
    setObservations("");
    setReferral("");
    setStatus("draft");
    setFollowUp("no");
    setOpen(true);
  };

  const openEdit = (row: any) => {
    setEditingId(row.id);
    setViewMode(false);
    setViewing(null);
    setStudentId(row.student_id_ref ?? "");
    setTemplateId(row.template_id ?? "");
    setTemplateVersion(String(row.template_version ?? 1));
    setAssessorName(row.assessor_name ?? "");
    setAssessmentDate(row.assessment_date ?? "");
    setHeightCm(measurement(row.results ?? {}, "height_cm", "height"));
    setWeightKg(measurement(row.results ?? {}, "weight_kg", "weight"));
    setObservations(row.observations ?? "");
    setReferral(row.referral ?? "");
    setStatus(row.status ?? "draft");
    setFollowUp(row.follow_up_required ? "yes" : "no");
    setOpen(true);
  };

  const openView = (row: any) => {
    setViewing(row);
    setViewMode(true);
    setEditingId(row.id);
    setOpen(true);
  };

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["health-assessments"] });

  const saveMutate = useMutation({
    mutationFn: () => {
      const results: Record<string, unknown> = {};
      if (heightCm) results.height_cm = Number(heightCm);
      if (weightKg) results.weight_kg = Number(weightKg);
      const bmi = computedBmi();
      if (bmi) results.bmi = Number(bmi);
      if (editingId) {
        return api.updateHealthAssessment(editingId, {
          observations: observations.trim() || undefined,
          referral: referral.trim() || undefined,
          follow_up_required: followUp === "yes",
          status: status as any,
          results: { ...(viewing?.results ?? {}), ...results },
        });
      }
      return api.createHealthAssessment({
        student_id_ref: studentId,
        template_id: templateId,
        template_version: parseInt(templateVersion) || 1,
        assessment_date: assessmentDate || undefined,
        assessor_name: assessorName.trim(),
        results,
        observations: observations.trim() || undefined,
        referral: referral.trim() || undefined,
        follow_up_required: followUp === "yes",
      });
    },
    onSuccess: () => {
      invalidate();
      setOpen(false);
      toast.success(editingId ? "Assessment updated" : "Assessment recorded");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to save assessment"),
  });

  const publishMutate = useMutation({
    mutationFn: (id: string) => api.publishHealthAssessment(id),
    onSuccess: () => {
      invalidate();
      toast.success("Assessment published");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to publish assessment"),
  });

  const downloadAssessment = (row: any) => {
    const student = studentById.get(row.student_id_ref);
    const lines = [
      "field,value",
      `student,${csvEscape(student ? `${student.first_name} ${student.last_name}` : row.student_id_ref)}`,
      `assessment_date,${csvEscape(row.assessment_date)}`,
      `assessor,${csvEscape(row.assessor_name)}`,
      `status,${csvEscape(row.status)}`,
      `height_cm,${csvEscape(measurement(row.results ?? {}, "height_cm", "height"))}`,
      `weight_kg,${csvEscape(measurement(row.results ?? {}, "weight_kg", "weight"))}`,
      `bmi,${csvEscape(bmiOf(row) === "-" ? "" : bmiOf(row))}`,
      `observations,${csvEscape(row.observations ?? "")}`,
      `referral,${csvEscape(row.referral ?? "")}`,
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `assessment-${row.id.slice(0, 8)}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const columns: DataTableColumn<any>[] = [
    {
      id: "student", isRowHeader: true,
      header: "Student",
      cell: (row: any) => {
        const student = studentById.get(row.student_id_ref);
        return (
          <span className="font-medium text-text-primary">
            {student ? `${student.first_name} ${student.last_name}`.trim() : "Unknown student"}
          </span>
        );
      },
    },
    { id: "roll", header: "Roll No", cell: () => <span className="text-text-tertiary">-</span> },
    { id: "camp", header: "Camp", cell: (row: any) => campNameOf(row) },
    {
      id: "class",
      header: "Class",
      cell: (row: any) => {
        const student = studentById.get(row.student_id_ref);
        return student?.class_id ? (
          (classNameById.get(student.class_id) ?? <span className="text-text-tertiary">-</span>)
        ) : (
          <span className="text-text-tertiary">-</span>
        );
      },
    },
    { id: "section", header: "Section", cell: () => <span className="text-text-tertiary">-</span> },
    { id: "height", header: "Height", cell: (row: any) => heightOf(row) },
    { id: "weight", header: "Weight", cell: (row: any) => weightOf(row) },
    { id: "bmi", header: "BMI", cell: (row: any) => bmiOf(row) },
    { id: "date", header: "Date", cell: (row: any) => formatDate(row.assessment_date) },
    {
      id: "actions",
      header: "Actions",
      cell: (row: any) => (
        <div className="flex items-center justify-end gap-1">
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolAssessmentsView} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiEyeLine} aria-label="View assessment" title="View assessment" onClick={() => openView(row)} />
          </PermissionGate>
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolAssessmentsView} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiFilePdf2Line} aria-label="Download assessment" title="Download assessment" className="text-text-error-primary" onClick={() => downloadAssessment(row)} />
          </PermissionGate>
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolAssessmentsManage} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiEditLine} aria-label="Edit assessment" title="Edit assessment" onClick={() => openEdit(row)} />
          </PermissionGate>
          {(row.status === "draft" || row.status === "submitted") && (
            <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolAssessmentsManage} fallback={null}>
              <Button variant="ghost" size="xs" iconOnly leadingIcon={RiSendPlaneLine} aria-label="Publish assessment" title="Publish assessment" onClick={() => publishMutate.mutate(row.id)} />
            </PermissionGate>
          )}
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
        <h1 className="flex items-center gap-2 text-title-2-semibold text-text-primary">
          <RiHeartPulseLine className="size-6 text-accent-600" aria-hidden />
          Health Assessments
        </h1>
        <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolAssessmentsManage} fallback={null}>
          <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openCreate}>
            New Assessment
          </Button>
        </PermissionGate>
      </div>

      {/* Filters */}
      <SectionCard className="p-4 sm:p-5">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_1fr_1fr_auto]">
          <div>
            <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Institution</label>
            <Select
              aria-label="Institution"
              selectedKey={draftInstitutionId ?? "all"}
              onSelectionChange={(key) => {
                setDraftInstitutionId(key && String(key) !== "all" ? String(key) : undefined);
                setDraftYearId(undefined);
              }}
              className="w-full"
            >
              <SelectItem id="all">All Institutions</SelectItem>
              {schools.map((school) => (
                <SelectItem key={school.id} id={school.id}>{school.name}</SelectItem>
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
              <SelectItem id="all">All</SelectItem>
              {(draftYearsData?.data ?? []).map((year) => (
                <SelectItem key={year.id} id={year.id}>{year.name}</SelectItem>
              ))}
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Camp</label>
            <Select
              aria-label="Camp"
              selectedKey={draftCampId ?? "all"}
              onSelectionChange={(key) =>
                setDraftCampId(key && String(key) !== "all" ? String(key) : undefined)
              }
              className="w-full"
            >
              <SelectItem id="all">All Camps</SelectItem>
              {camps.map((camp) => (
                <SelectItem key={camp.id} id={camp.id}>{camp.name}</SelectItem>
              ))}
            </Select>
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
                onChange={(value: string) => {
                  setSearch(value);
                  setPage(1);
                }}
                placeholder="Search..."
                aria-label="Search assessments"
              />
            </div>
          </div>

          {isLoading ? (
            <div className="flex h-64 items-center justify-center text-body-regular text-text-tertiary">
              Loading…
            </div>
          ) : (
            <DataTable flush
              aria-label="Health Assessments"
              columns={columns}
              rows={rows}
              rowId={(row: any) => row.id}
              empty={<EmptyState title="No assessments" body="Record your first health assessment." />}
            />
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-body-2-regular text-text-secondary">
              {total === 0
                ? "Showing 0 of 0 entries"
                : `Showing ${(page - 1) * perPage + 1} to ${Math.min(page * perPage, total)} of ${total} ${total === 1 ? "entry" : "entries"}`}
            </p>
            <nav aria-label="Health assessments pages" className="flex items-center gap-1.5">
              <button type="button" aria-label="First page" className={pageButtonClass(false, page <= 1)} disabled={page <= 1} onClick={() => setPage(1)}>«</button>
              <button type="button" aria-label="Previous page" className={pageButtonClass(false, page <= 1)} disabled={page <= 1} onClick={() => setPage((c) => Math.max(c - 1, 1))}>‹</button>
              <span aria-current="page" className={pageButtonClass(true, false)}>{page}</span>
              <button type="button" aria-label="Next page" className={pageButtonClass(false, page >= totalPages)} disabled={page >= totalPages} onClick={() => setPage((c) => Math.min(c + 1, totalPages))}>›</button>
              <button type="button" aria-label="Last page" className={pageButtonClass(false, page >= totalPages)} disabled={page >= totalPages} onClick={() => setPage(totalPages)}>»</button>
            </nav>
          </div>
        </div>
      </SectionCard>

      {/* Create / edit / view modal */}
      <Modal isOpen={open} onOpenChange={setOpen}>
        <ModalHeader
          title={viewMode ? "View Health Assessment" : editingId ? "Edit Health Assessment" : "New Assessment"}
        >
          {viewMode && viewing ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <p className="text-body-2-medium text-text-primary">
                  {(() => {
                    const student = studentById.get(viewing.student_id_ref);
                    return student ? `${student.first_name} ${student.last_name}`.trim() : "Unknown student";
                  })()}
                </p>
                <StatusBadge tone={viewing.status === "published" ? "success" : "neutral"}>
                  {viewing.status}
                </StatusBadge>
              </div>
              <dl className="grid grid-cols-2 gap-3 text-body-2-regular">
                <div><dt className="text-caption-1-semibold text-text-tertiary">Date</dt><dd className="text-text-primary">{formatDate(viewing.assessment_date)}</dd></div>
                <div><dt className="text-caption-1-semibold text-text-tertiary">Assessor</dt><dd className="text-text-primary">{viewing.assessor_name || "-"}</dd></div>
                <div><dt className="text-caption-1-semibold text-text-tertiary">Height</dt><dd className="text-text-primary">{heightOf(viewing)}</dd></div>
                <div><dt className="text-caption-1-semibold text-text-tertiary">Weight</dt><dd className="text-text-primary">{weightOf(viewing)}</dd></div>
                <div><dt className="text-caption-1-semibold text-text-tertiary">BMI</dt><dd className="text-text-primary">{bmiOf(viewing)}</dd></div>
                <div><dt className="text-caption-1-semibold text-text-tertiary">Camp</dt><dd className="text-text-primary">{campNameOf(viewing)}</dd></div>
              </dl>
              {viewing.observations && (
                <div>
                  <p className="text-caption-1-semibold text-text-tertiary">Observations</p>
                  <p className="text-body-regular text-text-primary">{viewing.observations}</p>
                </div>
              )}
              {viewing.referral && (
                <div>
                  <p className="text-caption-1-semibold text-text-tertiary">Referral</p>
                  <p className="text-body-regular text-text-primary">{viewing.referral}</p>
                </div>
              )}
              {viewing.results && Object.keys(viewing.results).length > 0 && (
                <div>
                  <p className="mb-1 text-caption-1-semibold text-text-tertiary">Results</p>
                  <ul className="flex flex-col gap-1">
                    {Object.entries(viewing.results).map(([key, value]) => (
                      <li key={key} className="flex justify-between gap-3 text-body-2-regular">
                        <span className="text-text-secondary">{key}</span>
                        <span className="text-text-primary">{String(value)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {!editingId && (
                <>
                  <div>
                    <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Student *</label>
                    <Select selectedKey={studentId} onSelectionChange={(key) => setStudentId(key ? String(key) : "")} className="w-full">
                      <SelectItem id="">Select student</SelectItem>
                      {students.map((student) => (
                        <SelectItem key={student.id} id={student.id}>
                          {student.first_name} {student.last_name} ({student.student_id})
                        </SelectItem>
                      ))}
                    </Select>
                  </div>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Template *</label>
                      <Select
                        selectedKey={templateId}
                        onSelectionChange={(key) => {
                          const id = key ? String(key) : "";
                          setTemplateId(id);
                          const tpl = (templatesData?.data ?? []).find((t) => t.id === id);
                          if (tpl) setTemplateVersion(String(tpl.version));
                        }}
                        className="w-full"
                      >
                        <SelectItem id="">Select template</SelectItem>
                        {(templatesData?.data ?? []).map((t) => (
                          <SelectItem key={t.id} id={t.id}>{t.name} (v{t.version})</SelectItem>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Assessor Name</label>
                      <Input value={assessorName} onChange={(v: string) => setAssessorName(v)} />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Assessment Date</label>
                    <Input value={assessmentDate} onChange={(v: string) => setAssessmentDate(v)} type="date" />
                  </div>
                </>
              )}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Height (cm)</label>
                  <Input value={heightCm} onChange={(v: string) => setHeightCm(v)} type="number" />
                </div>
                <div>
                  <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Weight (kg)</label>
                  <Input value={weightKg} onChange={(v: string) => setWeightKg(v)} type="number" />
                </div>
                <div>
                  <label className="mb-1 block text-caption-1-semibold text-text-tertiary">BMI</label>
                  <Input value={computedBmi()} isDisabled placeholder="Auto" aria-label="BMI (computed from height and weight)" />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Observations</label>
                <Input value={observations} onChange={(v: string) => setObservations(v)} />
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Referral</label>
                  <Input value={referral} onChange={(v: string) => setReferral(v)} />
                </div>
                <div>
                  <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Follow-up Required</label>
                  <Select selectedKey={followUp} onSelectionChange={(key) => setFollowUp(key ? String(key) : "no")} className="w-full">
                    <SelectItem id="no">No</SelectItem>
                    <SelectItem id="yes">Yes</SelectItem>
                  </Select>
                </div>
              </div>
              {editingId && (
                <div>
                  <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Status</label>
                  <Select selectedKey={status} onSelectionChange={(key) => setStatus(key ? String(key) : "draft")} className="w-full">
                    <SelectItem id="draft">Draft</SelectItem>
                    <SelectItem id="submitted">Submitted</SelectItem>
                    <SelectItem id="published">Published</SelectItem>
                    <SelectItem id="amended">Amended</SelectItem>
                  </Select>
                </div>
              )}
            </div>
          )}
        </ModalHeader>
        <ModalFooter>
          <Button variant="ghost" size="small" onClick={() => setOpen(false)}>
            {viewMode ? "Close" : "Cancel"}
          </Button>
          {!viewMode && (
            <Button
              variant="primary"
              size="small"
              disabled={
                saveMutate.isPending ||
                (!editingId && (!studentId || !templateId || !assessorName.trim()))
              }
              onClick={() => saveMutate.mutate()}
            >
              {editingId ? "Save Changes" : "Record Assessment"}
            </Button>
          )}
        </ModalFooter>
      </Modal>
    </div>
  );
}
