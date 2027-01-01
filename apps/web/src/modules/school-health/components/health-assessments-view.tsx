"use client";
import { useAuth } from "@/stores/auth-store";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  RiAddLine,
  RiEditLine,
  RiEyeLine,
  RiFilePdf2Line,
  RiHeartPulseLine,
  RiSendPlaneLine,
} from "@/lib/icons";

import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { Pagination } from "@workspace/ui/components/base/pagination/pagination";
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader } from "@workspace/ui/components/base/drawer/drawer";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { PermissionGate } from "@workspace/ui/components/patterns/permission-gate";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { formatDate } from "@workspace/shared/format";
import { PERMISSIONS } from "@workspace/shared/permissions";
import type { HealthAssessment } from "@workspace/shared/types";
import {
  useHealthAssessments,
  useHealthCamps,
  useStudents,
} from "@workspace/api-client/hooks";
import { useSchoolOptions } from "@/lib/use-school-options";
import { formatBmi, formatHeight, formatWeight, resultValue } from "@/lib/assessment-results";
import { api } from "@workspace/api-client/client";
import { toast } from "@workspace/ui/components/base/toast/toast";

const STATUS_TONE: Record<string, StatusTone> = {
  draft: "neutral",
  submitted: "info",
  published: "success",
  amended: "warning",
};

function csvEscape(value: unknown): string {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function heightOf(row: HealthAssessment): string {
  return formatHeight(row.results) || "–";
}

function weightOf(row: HealthAssessment): string {
  return formatWeight(row.results) || "–";
}

function bmiOf(row: HealthAssessment): string {
  return formatBmi(row.results) || "–";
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

  const [institutionId, setInstitutionId] = useState<string | undefined>(undefined);
  const [yearId, setYearId] = useState<string | undefined>(undefined);
  const [campId, setCampId] = useState<string | undefined>(undefined);

  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);
  const [search, setSearch] = useState("");

  const { data: yearsData } = useQuery({
    queryKey: ["academic-years", institutionId],
    queryFn: () =>
      api.academicYears({ institution_id: institutionId as string, per_page: 100 }),
    enabled: Boolean(institutionId),
  });
  const { data: classesData } = useQuery({
    queryKey: ["classes", institutionId],
    queryFn: () =>
      api.classes({ institution_id: institutionId as string, per_page: 100 }),
    enabled: Boolean(institutionId),
  });

  const { data, isLoading, isError, refetch } = useHealthAssessments({
    page,
    per_page: perPage,
    institution_id: institutionId,
    academic_year_id: yearId,
  });

  const studentById = useMemo(
    () => new Map(students.map((student) => [student.id, student])),
    [students],
  );
  const campById = useMemo(() => new Map(camps.map((camp) => [camp.id, camp])), [camps]);
  const classNameById = useMemo(
    () => new Map((classesData?.data ?? []).map((klass) => [klass.id, klass.name])),
    [classesData],
  );

  const campNameOf = (row: HealthAssessment): string => {
    const results = row.results ?? {};
    if (results.camp_name) return String(results.camp_name);
    if (results.camp_id && campById.get(String(results.camp_id))) {
      return campById.get(String(results.camp_id))?.name ?? "–";
    }
    return "–";
  };

  // Institution/year filtering is server-side; camp + text search filter
  // the current server page (assessments have no camp link in the schema).
  const pageRows = data?.data ?? [];
  const campFiltered = campId
    ? pageRows.filter((row) => {
        const camp = campById.get(campId);
        const results = row.results ?? {};
        return (
          String(results.camp_id ?? "") === campId ||
          (camp ? String(results.camp_name ?? "") === camp.name : false)
        );
      })
    : pageRows;
  const needle = search.trim().toLowerCase();
  const rows = needle
    ? campFiltered.filter((row) => {
        const student = studentById.get(row.student_id_ref);
        const name = student ? `${student.first_name} ${student.last_name}` : "";
        return (
          name.toLowerCase().includes(needle) ||
          student?.student_id.toLowerCase().includes(needle)
        );
      })
    : campFiltered;
  const serverTotal = data?.meta?.total ?? rows.length;
  const total = campId || needle ? rows.length : serverTotal;
  const totalPages = Math.max(Math.ceil(serverTotal / perPage), 1);

  const filtersActive =
    Boolean(institutionId) || Boolean(yearId) || Boolean(campId) || search.trim() !== "";

  const clearFilters = () => {
    setInstitutionId(undefined);
    setYearId(undefined);
    setCampId(undefined);
    setSearch("");
    setPage(1);
  };

  // Create / edit / view modal
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState(false);
  const [viewing, setViewing] = useState<HealthAssessment | null>(null);
  const [studentId, setStudentId] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [templateVersion, setTemplateVersion] = useState("1");
  const [assessorName, setAssessorName] = useState("");
  const [assessmentDate, setAssessmentDate] = useState("");
  const [heightCm, setHeightCm] = useState("");
  const [weightKg, setWeightKg] = useState("");
  const [observations, setObservations] = useState("");
  const [referral, setReferral] = useState("");
  const [status, setStatus] = useState<HealthAssessment["status"]>("draft");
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

  const openEdit = (row: HealthAssessment) => {
    setEditingId(row.id);
    setViewMode(false);
    setViewing(null);
    setStudentId(row.student_id_ref ?? "");
    setTemplateId(row.template_id ?? "");
    setTemplateVersion(String(row.template_version ?? 1));
    setAssessorName(row.assessor_name ?? "");
    setAssessmentDate(row.assessment_date ?? "");
    setHeightCm(resultValue(row.results, "height_cm", "height"));
    setWeightKg(resultValue(row.results, "weight_kg", "weight"));
    setObservations(row.observations ?? "");
    setReferral(row.referral ?? "");
    setStatus(row.status ?? "draft");
    setFollowUp(row.follow_up_required ? "yes" : "no");
    setOpen(true);
  };

  const openView = (row: HealthAssessment) => {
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
          status,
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
    onError: (err: unknown) => toast.error(errorMessage(err, "Failed to save assessment")),
  });

  const publishMutate = useMutation({
    mutationFn: (id: string) => api.publishHealthAssessment(id),
    onSuccess: () => {
      invalidate();
      toast.success("Assessment published");
    },
    onError: (err: unknown) => toast.error(errorMessage(err, "Failed to publish assessment")),
  });

  const downloadAssessment = (row: HealthAssessment) => {
    const student = studentById.get(row.student_id_ref);
    const lines = [
      "field,value",
      `student,${csvEscape(student ? `${student.first_name} ${student.last_name}` : row.student_id_ref)}`,
      `assessment_date,${csvEscape(row.assessment_date)}`,
      `assessor,${csvEscape(row.assessor_name)}`,
      `status,${csvEscape(row.status)}`,
      `height_cm,${csvEscape(resultValue(row.results, "height_cm", "height"))}`,
      `weight_kg,${csvEscape(resultValue(row.results, "weight_kg", "weight"))}`,
      `bmi,${csvEscape(bmiOf(row) === "–" ? "" : bmiOf(row))}`,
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

  const permissions = user?.permissions ?? [];
  const canManage = permissions.includes(PERMISSIONS.schoolAssessmentsManage);

  const columns: DataTableColumn<HealthAssessment>[] = [
    {
      id: "student",
      isRowHeader: true,
      header: "Student",
      cell: (row) => {
        const student = studentById.get(row.student_id_ref);
        return (
          <div className="min-w-0">
            <p className="truncate font-medium text-text-primary">
              {student ? `${student.first_name} ${student.last_name}`.trim() : "Unknown student"}
            </p>
            {student ? (
              <p className="truncate text-caption-1-regular text-text-tertiary">{student.student_id}</p>
            ) : null}
          </div>
        );
      },
    },
    { id: "camp", header: "Camp", cell: (row) => campNameOf(row) },
    {
      id: "class",
      header: "Class",
      cell: (row) => {
        const student = studentById.get(row.student_id_ref);
        return student?.class_id ? (
          (classNameById.get(student.class_id) ?? <span className="text-text-tertiary">–</span>)
        ) : (
          <span className="text-text-tertiary">–</span>
        );
      },
    },
    { id: "height", header: "Height", cell: (row) => heightOf(row) },
    { id: "weight", header: "Weight", cell: (row) => weightOf(row) },
    { id: "bmi", header: "BMI", cell: (row) => bmiOf(row) },
    { id: "date", header: "Date", cell: (row) => formatDate(row.assessment_date) },
    {
      id: "status",
      header: "Status",
      cell: (row) => (
        <StatusBadge tone={STATUS_TONE[row.status] ?? "neutral"}>
          {String(row.status).charAt(0).toUpperCase() + String(row.status).slice(1)}
        </StatusBadge>
      ),
    },
    {
      id: "actions",
      header: "Actions",
      cell: (row) => (
        <div className="flex items-center justify-end gap-1">
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolAssessmentsView} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiEyeLine} aria-label="View assessment" title="View assessment" onClick={() => openView(row)} />
          </PermissionGate>
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolAssessmentsView} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiFilePdf2Line} aria-label="Download assessment" title="Download assessment" onClick={() => downloadAssessment(row)} />
          </PermissionGate>
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolAssessmentsManage} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiEditLine} aria-label="Edit assessment" title="Edit assessment" onClick={() => openEdit(row)} />
          </PermissionGate>
          {(row.status === "draft" || row.status === "submitted") && (
            <PermissionGate permissions={permissions} require={PERMISSIONS.schoolAssessmentsManage} fallback={null}>
              <Button variant="ghost" size="xs" iconOnly leadingIcon={RiSendPlaneLine} aria-label="Publish assessment" title="Publish assessment" onClick={() => publishMutate.mutate(row.id)} />
            </PermissionGate>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Health assessments"
        description="Screening results recorded for students, from draft to published."
        actions={
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolAssessmentsManage} fallback={null}>
            <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openCreate}>
              New assessment
            </Button>
          </PermissionGate>
        }
      />

      <DataTable
        aria-label="Health assessments"
        columns={columns}
        rows={rows}
        rowId={(row) => row.id}
        isLoading={isLoading}
        onResetFilters={clearFilters}
        filtersActive={filtersActive}
        toolbar={
          <>
            <div className="w-full sm:w-56">
              <Input
                value={search}
                onChange={(value: string) => {
                  setSearch(value);
                  setPage(1);
                }}
                placeholder="Search students"
                aria-label="Search assessments"
              />
            </div>
            <Select
              aria-label="Institution"
              selectedKey={institutionId ?? "all"}
              onSelectionChange={(key) => {
                setInstitutionId(key && String(key) !== "all" ? String(key) : undefined);
                setYearId(undefined);
                setCampId(undefined);
                setPage(1);
              }}
              className="w-48"
            >
              <SelectItem id="all">All institutions</SelectItem>
              {schools.map((school) => (
                <SelectItem key={school.id} id={school.id}>
                  {school.name}
                </SelectItem>
              ))}
            </Select>
            <Select
              aria-label="Academic year"
              selectedKey={yearId ?? "all"}
              onSelectionChange={(key) => {
                setYearId(key && String(key) !== "all" ? String(key) : undefined);
                setPage(1);
              }}
              isDisabled={!institutionId}
              className="w-40"
            >
              <SelectItem id="all">All years</SelectItem>
              {(yearsData?.data ?? []).map((year) => (
                <SelectItem key={year.id} id={year.id}>
                  {year.name}
                </SelectItem>
              ))}
            </Select>
            <Select
              aria-label="Camp"
              selectedKey={campId ?? "all"}
              onSelectionChange={(key) => setCampId(key && String(key) !== "all" ? String(key) : undefined)}
              className="w-40"
            >
              <SelectItem id="all">All camps</SelectItem>
              {camps.map((camp) => (
                <SelectItem key={camp.id} id={camp.id}>
                  {camp.name}
                </SelectItem>
              ))}
            </Select>
            <span className="flex items-center gap-2">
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
            </span>
          </>
        }
        error={
          isError ? (
            <ErrorState
              title="Could not load health assessments"
              message="The health assessments request failed. Check your connection and try again."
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
            icon={RiHeartPulseLine}
            title={filtersActive ? "No assessments match these filters" : "No assessments yet"}
            body={
              filtersActive
                ? "Try a wider filter, or clear them to see everything."
                : "Record the first screening to start building each student's health history."
            }
            action={
              filtersActive ? (
                <Button variant="secondary" size="small" onClick={clearFilters}>
                  Clear filters
                </Button>
              ) : canManage ? (
                <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openCreate}>
                  New assessment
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
              {campId || needle ? " matched on this page" : ""}
            </p>
            <Pagination aria-label="Health assessments pages" page={page} totalPages={totalPages} onChange={setPage} className="w-auto" />
          </div>
        }
      />

      {/* Create / edit / view modal */}
      <Drawer size="lg" isOpen={open} onOpenChange={setOpen}>
        <DrawerHeader
          title={viewMode ? "Health assessment" : editingId ? "Edit health assessment" : "New assessment"}
          description={
            viewMode
              ? "Everything recorded for this screening."
              : editingId
                ? "Update the measurements, notes or status."
                : "Record height, weight and notes for a student screening."
          }
        />
        <DrawerBody className="flex flex-col gap-4 py-2">
          {viewMode && viewing ? (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-3">
                <p className="text-body-medium text-text-primary">
                  {(() => {
                    const student = studentById.get(viewing.student_id_ref);
                    return student ? `${student.first_name} ${student.last_name}`.trim() : "Unknown student";
                  })()}
                </p>
                <StatusBadge tone={STATUS_TONE[viewing.status] ?? "neutral"}>
                  {String(viewing.status).charAt(0).toUpperCase() + String(viewing.status).slice(1)}
                </StatusBadge>
              </div>
              <dl className="grid grid-cols-2 gap-3 text-body-2-regular sm:grid-cols-3">
                <div><dt className="text-caption-1-semibold text-text-tertiary">Date</dt><dd className="text-text-primary">{formatDate(viewing.assessment_date)}</dd></div>
                <div><dt className="text-caption-1-semibold text-text-tertiary">Assessor</dt><dd className="text-text-primary">{viewing.assessor_name || "–"}</dd></div>
                <div><dt className="text-caption-1-semibold text-text-tertiary">Camp</dt><dd className="text-text-primary">{campNameOf(viewing)}</dd></div>
                <div><dt className="text-caption-1-semibold text-text-tertiary">Height</dt><dd className="text-text-primary">{heightOf(viewing)}</dd></div>
                <div><dt className="text-caption-1-semibold text-text-tertiary">Weight</dt><dd className="text-text-primary">{weightOf(viewing)}</dd></div>
                <div><dt className="text-caption-1-semibold text-text-tertiary">BMI</dt><dd className="text-text-primary">{bmiOf(viewing)}</dd></div>
              </dl>
              {viewing.observations && (
                <div>
                  <p className="text-caption-1-semibold text-text-tertiary">Observations</p>
                  <p className="text-body-2-regular text-text-primary">{viewing.observations}</p>
                </div>
              )}
              {viewing.referral && (
                <div>
                  <p className="text-caption-1-semibold text-text-tertiary">Referral</p>
                  <p className="text-body-2-regular text-text-primary">{viewing.referral}</p>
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
            <div className="flex flex-col gap-4">
              {!editingId && (
                <>
                  <Select
                    label="Student"
                    isRequired
                    selectedKey={studentId}
                    onSelectionChange={(key) => setStudentId(key ? String(key) : "")}
                    className="w-full"
                  >
                    <SelectItem id="">Select student</SelectItem>
                    {students.map((student) => (
                      <SelectItem key={student.id} id={student.id}>
                        {student.first_name} {student.last_name} ({student.student_id})
                      </SelectItem>
                    ))}
                  </Select>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Select
                      label="Template"
                      isRequired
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
                    <Input label="Assessor name" value={assessorName} onChange={(v: string) => setAssessorName(v)} />
                  </div>
                  <Input label="Assessment date" value={assessmentDate} onChange={(v: string) => setAssessmentDate(v)} type="date" />
                </>
              )}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <Input label="Height (cm)" value={heightCm} onChange={(v: string) => setHeightCm(v)} type="number" />
                <Input label="Weight (kg)" value={weightKg} onChange={(v: string) => setWeightKg(v)} type="number" />
                <Input label="BMI" value={computedBmi()} isDisabled placeholder="Auto" aria-label="BMI, computed from height and weight" />
              </div>
              <Input label="Observations" value={observations} onChange={(v: string) => setObservations(v)} />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Input label="Referral" value={referral} onChange={(v: string) => setReferral(v)} />
                <Select label="Follow-up required" selectedKey={followUp} onSelectionChange={(key) => setFollowUp(key ? String(key) : "no")} className="w-full">
                  <SelectItem id="no">No</SelectItem>
                  <SelectItem id="yes">Yes</SelectItem>
                </Select>
              </div>
              {editingId && (
                <Select label="Status" selectedKey={status} onSelectionChange={(key) => setStatus(key ? (String(key) as HealthAssessment["status"]) : "draft")} className="w-full">
                  <SelectItem id="draft">Draft</SelectItem>
                  <SelectItem id="submitted">Submitted</SelectItem>
                  <SelectItem id="published">Published</SelectItem>
                  <SelectItem id="amended">Amended</SelectItem>
                </Select>
              )}
            </div>
          )}
        </DrawerBody>
        <DrawerFooter>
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
              {editingId ? "Save changes" : "Record assessment"}
            </Button>
          )}
        </DrawerFooter>
      </Drawer>
    </div>
  );
}
