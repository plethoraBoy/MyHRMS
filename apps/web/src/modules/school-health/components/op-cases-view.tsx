"use client";
import { useAuth } from "@/stores/auth-store";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  RiAddLine,
  RiCloseCircleLine,
  RiDownloadLine,
  RiEditLine,
  RiEyeLine,
  RiFilter3Line,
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
import { formatDate } from "@workspace/shared/format";
import { PERMISSIONS } from "@workspace/shared/permissions";
import {
  useComplaints,
  useOPCases,
  useStudents,
} from "@workspace/api-client/hooks";
import { useSchoolOptions } from "@/lib/use-school-options";
import { api } from "@workspace/api-client/client";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { cx } from "@workspace/ui/utils/cx";
import { useDebouncedValue } from "@/lib/use-debounced-value";

function csvEscape(value: unknown): string {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function toISODate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

const STATUS_TONE: Record<string, "success" | "warning" | "danger" | "info" | "neutral"> = {
  open: "info",
  in_treatment: "warning",
  referred: "neutral",
  closed: "success",
  cancelled: "danger",
};

export function OPCasesView() {
  const queryClient = useQueryClient();
  const user = useAuth((state) => state.user);
  const { data: schoolsData } = useSchoolOptions();
  const { data: studentsData } = useStudents({ per_page: 100 });
  const { data: complaintsData } = useComplaints({ per_page: 200 });
  const schools = schoolsData?.data ?? [];

  const [draftInstitutionId, setDraftInstitutionId] = useState<string | undefined>(undefined);
  const [draftPatientType, setDraftPatientType] = useState("all");
  const [draftFrom, setDraftFrom] = useState("");
  const [draftTo, setDraftTo] = useState("");
  const [appliedInstitutionId, setAppliedInstitutionId] = useState<string | undefined>(undefined);
  const [appliedFrom, setAppliedFrom] = useState("");
  const [appliedTo, setAppliedTo] = useState("");

  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search);

  const { data: appliedClassesData } = useQuery({
    queryKey: ["classes", appliedInstitutionId],
    queryFn: () =>
      api.classes({ institution_id: appliedInstitutionId as string, per_page: 100 }),
    enabled: Boolean(appliedInstitutionId),
  });

  const { data, isLoading } = useOPCases({
    page,
    per_page: perPage,
    institution_id: appliedInstitutionId,
    from: appliedFrom || undefined,
    to: appliedTo || undefined,
    search: debouncedSearch.trim() || undefined,
  });

  const schoolNameById = useMemo(
    () => new Map(schools.map((school) => [school.id, school.name])),
    [schools],
  );
  const studentById = useMemo(
    () => new Map((studentsData?.data ?? []).map((student) => [student.id, student])),
    [studentsData],
  );
  const complaintNameById = useMemo(
    () => new Map((complaintsData?.data ?? []).map((complaint) => [complaint.id, complaint.name])),
    [complaintsData],
  );
  const classNameById = useMemo(
    () => new Map((appliedClassesData?.data ?? []).map((klass) => [klass.id, klass.name])),
    [appliedClassesData],
  );

  const rows = data?.data ?? [];
  const total = data?.meta?.total ?? rows.length;
  const totalPages = Math.max(Math.ceil(total / perPage), 1);

  const applyFilters = () => {
    setAppliedInstitutionId(draftInstitutionId);
    setAppliedFrom(draftFrom);
    setAppliedTo(draftTo);
    setPage(1);
  };
  const clearFilters = () => {
    setDraftInstitutionId(undefined);
    setDraftPatientType("all");
    setDraftFrom("");
    setDraftTo("");
    setAppliedInstitutionId(undefined);
    setAppliedFrom("");
    setAppliedTo("");
    setSearch("");
    setPage(1);
  };
  const applyPreset = (preset: "today" | "week" | "month") => {
    const now = new Date();
    const to = toISODate(now);
    let from = to;
    if (preset === "week") {
      const start = new Date(now);
      start.setDate(now.getDate() - ((now.getDay() + 6) % 7));
      from = toISODate(start);
    } else if (preset === "month") {
      from = `${to.slice(0, 7)}-01`;
    }
    setDraftFrom(from);
    setDraftTo(to);
    setAppliedFrom(from);
    setAppliedTo(to);
    setPage(1);
  };

  // Create / edit / view modal
  const todayISO = toISODate(new Date());
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState(false);
  const [viewing, setViewing] = useState<any>(null);
  const [caseNumber, setCaseNumber] = useState("");
  const [studentId, setStudentId] = useState("");
  const [visitDate, setVisitDate] = useState(todayISO);
  const [visitTime, setVisitTime] = useState("");
  const [priority, setPriority] = useState("normal");
  const [complaintId, setComplaintId] = useState("");
  const [symptoms, setSymptoms] = useState("");
  const [observations, setObservations] = useState("");
  const [treatment, setTreatment] = useState("");
  const [diagnosis, setDiagnosis] = useState("");
  const [referral, setReferral] = useState("");
  const [status, setStatus] = useState("open");
  const [followUpDate, setFollowUpDate] = useState("");

  const openCreate = () => {
    setEditingId(null);
    setViewMode(false);
    setViewing(null);
    setCaseNumber("");
    setStudentId("");
    setVisitDate(todayISO);
    setVisitTime("");
    setPriority("normal");
    setComplaintId("");
    setSymptoms("");
    setObservations("");
    setTreatment("");
    setDiagnosis("");
    setReferral("");
    setStatus("open");
    setFollowUpDate("");
    setOpen(true);
  };

  const openEdit = (row: any) => {
    setEditingId(row.id);
    setViewMode(false);
    setViewing(null);
    setCaseNumber(row.case_number ?? "");
    setStudentId(row.student_id_ref ?? "");
    setVisitDate((row.visit_date ?? "").slice(0, 10));
    setVisitTime(row.visit_time ?? "");
    setPriority(row.priority ?? "normal");
    setComplaintId(row.complaint_id ?? "");
    setSymptoms(row.symptoms ?? "");
    setObservations(row.observations ?? "");
    setTreatment(row.treatment ?? "");
    setDiagnosis(row.diagnosis ?? "");
    setReferral(row.referred_to ?? "");
    setStatus(row.status ?? "open");
    setFollowUpDate((row.follow_up_date ?? "").slice(0, 10));
    setOpen(true);
  };

  const openView = (row: any) => {
    setViewing(row);
    setViewMode(true);
    setEditingId(row.id);
    setOpen(true);
  };

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["op-cases"] });

  const saveMutate = useMutation({
    mutationFn: () => {
      const student = studentById.get(studentId);
      const body = {
        case_number: caseNumber.trim(),
        student_id_ref: studentId,
        institution_id: student?.institution_id ?? undefined,
        visit_date: visitDate || undefined,
        visit_time: visitTime || undefined,
        priority,
        complaint_id: complaintId || undefined,
        symptoms: symptoms.trim() || undefined,
        observations: observations.trim() || undefined,
      };
      if (editingId) {
        return api.updateOPCase(editingId, {
          ...body,
          priority: priority as "low" | "normal" | "urgent" | "emergency",
          treatment: treatment.trim() || undefined,
          diagnosis: diagnosis.trim() || undefined,
          referred_to: referral.trim() || undefined,
          follow_up_date: followUpDate || undefined,
          status: status as any,
        });
      }
      return api.createOPCase(body);
    },
    onSuccess: () => {
      invalidate();
      setOpen(false);
      toast.success(editingId ? "OP case updated" : "OP case created");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to save OP case"),
  });

  const closeMutate = useMutation({
    mutationFn: (id: string) => api.closeOPCase(id),
    onSuccess: () => {
      invalidate();
      toast.success("OP case closed");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to close OP case"),
  });

  const downloadCase = (row: any) => {
    const student = studentById.get(row.student_id_ref);
    const lines = [
      "field,value",
      `case_number,${csvEscape(row.case_number)}`,
      `date,${csvEscape(row.visit_date)}`,
      `patient,${csvEscape(student ? `${student.first_name} ${student.last_name}` : "")}`,
      `status,${csvEscape(row.status)}`,
      `priority,${csvEscape(row.priority)}`,
      `complaint,${csvEscape(row.complaint_id ? (complaintNameById.get(row.complaint_id) ?? "") : (row.symptoms ?? ""))}`,
      `treatment,${csvEscape(row.treatment ?? "")}`,
      `diagnosis,${csvEscape(row.diagnosis ?? "")}`,
      `observations,${csvEscape(row.observations ?? "")}`,
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `op-case-${row.case_number}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const patientName = (row: any) => {
    const student = studentById.get(row.student_id_ref);
    return student ? `${student.first_name} ${student.last_name}`.trim() : null;
  };

  const columns: DataTableColumn<any>[] = [
    {
      id: "case_number", isRowHeader: true,
      header: "Case #",
      cell: (row: any) => (
        <span className="whitespace-nowrap rounded-md border border-border-button-default bg-background-secondary-default px-1.5 py-0.5 text-caption-1-medium text-text-secondary">
          {row.case_number}
        </span>
      ),
    },
    {
      id: "date",
      header: "Date",
      cell: (row: any) => (
        <span className="flex flex-col whitespace-nowrap">
          <span className="text-body-2-medium text-text-primary">{formatDate(row.visit_date)}</span>
          <span className="text-caption-1-regular text-text-tertiary">
            {row.visit_time ? row.visit_time.slice(0, 5) : ""}
          </span>
        </span>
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
      id: "patient_type",
      header: "Patient Type",
      cell: () => (
        <span className="inline-flex rounded-full bg-accent-800 px-2 py-0.5 text-caption-1-medium text-text-white">
          Student
        </span>
      ),
    },
    {
      id: "patient",
      header: "Patient",
      cell: (row: any) => patientName(row) ?? <span className="text-text-tertiary">-</span>,
    },
    { id: "roll", header: "Roll No", cell: () => <span className="text-text-tertiary">-</span> },
    {
      id: "class_group",
      header: "Class / Group",
      cell: (row: any) => {
        const student = studentById.get(row.student_id_ref);
        return student?.class_id ? (
          (classNameById.get(student.class_id) ?? <span className="text-text-tertiary">—</span>)
        ) : (
          <span className="text-text-tertiary">—</span>
        );
      },
    },
    {
      id: "complaints",
      header: "Complaints",
      cell: (row: any) =>
        row.complaint_id
          ? (complaintNameById.get(row.complaint_id) ?? row.symptoms ?? <span className="text-text-tertiary">-</span>)
          : (row.symptoms ?? <span className="text-text-tertiary">-</span>),
    },
    {
      id: "treatment",
      header: "Treatment",
      cell: (row: any) => row.treatment ?? <span className="text-text-tertiary">-</span>,
    },
    {
      id: "actions",
      header: "Actions",
      cell: (row: any) => (
        <div className="grid w-fit grid-cols-2 justify-self-end gap-1">
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolOPCasesView} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiEyeLine} aria-label="View case" title="View case" onClick={() => openView(row)} />
          </PermissionGate>
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolOPCasesView} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiDownloadLine} aria-label="Download case" title="Download case" className="text-text-error-primary" onClick={() => downloadCase(row)} />
          </PermissionGate>
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolOPCasesManage} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiEditLine} aria-label="Edit case" title="Edit case" onClick={() => openEdit(row)} />
          </PermissionGate>
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolOPCasesManage} fallback={null}>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiCloseCircleLine}
              aria-label="Close case"
              title="Close case"
              className="text-text-error-primary"
              onClick={() => {
                if (window.confirm("Close this OP case?")) closeMutate.mutate(row.id);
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

  const students = studentsData?.data ?? [];
  const complaints = complaintsData?.data ?? [];

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="flex items-center gap-2 text-title-2-semibold text-text-primary">
          <RiTeamLine className="size-6 text-accent-600" aria-hidden />
          OP Cases
        </h1>
        <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolOPCasesManage} fallback={null}>
          <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openCreate}>
            New Case
          </Button>
        </PermissionGate>
      </div>

      {/* Filters */}
      <SectionCard className="p-4 sm:p-5">
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-[1fr_1fr_1fr_1fr_auto]">
          <div>
            <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Institution</label>
            <Select
              aria-label="Institution"
              selectedKey={draftInstitutionId ?? "all"}
              onSelectionChange={(key) =>
                setDraftInstitutionId(key && String(key) !== "all" ? String(key) : undefined)
              }
              className="w-full"
            >
              <SelectItem id="all">All Institutions</SelectItem>
              {schools.map((school) => (
                <SelectItem key={school.id} id={school.id}>{school.name}</SelectItem>
              ))}
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Patient Type</label>
            <Select
              aria-label="Patient Type"
              selectedKey={draftPatientType}
              onSelectionChange={(key) => setDraftPatientType(key ? String(key) : "all")}
              className="w-full"
            >
              <SelectItem id="all">All</SelectItem>
              <SelectItem id="student">Student</SelectItem>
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
          <div className="col-span-2 flex flex-wrap items-end gap-2 xl:col-span-1">
            <Button variant="primary" size="small" leadingIcon={RiFilter3Line} onClick={applyFilters}>
              Filter
            </Button>
            <Button variant="secondary" size="small" onClick={clearFilters}>
              Clear
            </Button>
            <Button variant="secondary" size="small" onClick={() => applyPreset("today")}>
              Today
            </Button>
            <Button variant="secondary" size="small" onClick={() => applyPreset("week")}>
              This Week
            </Button>
            <Button variant="secondary" size="small" onClick={() => applyPreset("month")}>
              This Month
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
                placeholder="Search cases..."
                aria-label="Search cases"
              />
            </div>
          </div>

          {isLoading ? (
            <div className="flex h-64 items-center justify-center text-body-regular text-text-tertiary">
              Loading…
            </div>
          ) : (
            <DataTable flush
              aria-label="OP Cases"
              columns={columns}
              rows={rows}
              rowId={(row: any) => row.id}
              empty={<EmptyState title="No OP cases" body="Create your first OP case." />}
            />
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-body-2-regular text-text-secondary">
              {total === 0
                ? "Showing 0 of 0 entries"
                : `Showing ${(page - 1) * perPage + 1} to ${Math.min(page * perPage, total)} of ${total} ${total === 1 ? "entry" : "entries"}`}
            </p>
            <nav aria-label="OP cases pages" className="flex items-center gap-1.5">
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
        <ModalHeader title={viewMode ? "View OP Case" : editingId ? "Edit OP Case" : "New OP Case"}>
          {viewMode && viewing ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <span className="rounded-md border border-border-button-default bg-background-secondary-default px-1.5 py-0.5 text-caption-1-medium text-text-secondary">
                  {viewing.case_number}
                </span>
                <StatusBadge tone={STATUS_TONE[viewing.status] ?? "neutral"}>
                  {viewing.status}
                </StatusBadge>
              </div>
              <dl className="grid grid-cols-2 gap-3 text-body-2-regular">
                <div><dt className="text-caption-1-semibold text-text-tertiary">Date</dt><dd className="text-text-primary">{formatDate(viewing.visit_date)}{viewing.visit_time ? ` · ${viewing.visit_time.slice(0, 5)}` : ""}</dd></div>
                <div><dt className="text-caption-1-semibold text-text-tertiary">Patient</dt><dd className="text-text-primary">{patientName(viewing) ?? "-"}</dd></div>
                <div><dt className="text-caption-1-semibold text-text-tertiary">Institution</dt><dd className="text-text-primary">{viewing.institution_id ? (schoolNameById.get(viewing.institution_id) ?? "-") : "-"}</dd></div>
                <div><dt className="text-caption-1-semibold text-text-tertiary">Priority</dt><dd className="text-text-primary">{viewing.priority}</dd></div>
                <div><dt className="text-caption-1-semibold text-text-tertiary">Complaint</dt><dd className="text-text-primary">{viewing.complaint_id ? (complaintNameById.get(viewing.complaint_id) ?? viewing.symptoms ?? "-") : (viewing.symptoms ?? "-")}</dd></div>
                <div><dt className="text-caption-1-semibold text-text-tertiary">Treatment</dt><dd className="text-text-primary">{viewing.treatment ?? "-"}</dd></div>
                <div><dt className="text-caption-1-semibold text-text-tertiary">Diagnosis</dt><dd className="text-text-primary">{viewing.diagnosis ?? "-"}</dd></div>
                <div><dt className="text-caption-1-semibold text-text-tertiary">Referred To</dt><dd className="text-text-primary">{viewing.referred_to ?? "-"}</dd></div>
              </dl>
              {viewing.observations && (
                <div>
                  <p className="text-caption-1-semibold text-text-tertiary">Observations</p>
                  <p className="text-body-regular text-text-primary">{viewing.observations}</p>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {!editingId && (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Case Number *</label>
                    <Input value={caseNumber} onChange={(v: string) => setCaseNumber(v)} placeholder="OP-2026-0001" />
                  </div>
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
                </div>
              )}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Visit Date</label>
                  <Input value={visitDate} onChange={(v: string) => setVisitDate(v)} type="date" />
                </div>
                <div>
                  <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Visit Time</label>
                  <Input value={visitTime} onChange={(v: string) => setVisitTime(v)} type="time" />
                </div>
                <div>
                  <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Priority</label>
                  <Select selectedKey={priority} onSelectionChange={(key) => setPriority(key ? String(key) : "normal")} className="w-full">
                    <SelectItem id="low">Low</SelectItem>
                    <SelectItem id="normal">Normal</SelectItem>
                    <SelectItem id="urgent">Urgent</SelectItem>
                    <SelectItem id="emergency">Emergency</SelectItem>
                  </Select>
                </div>
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Complaint</label>
                <Select selectedKey={complaintId} onSelectionChange={(key) => setComplaintId(key ? String(key) : "")} className="w-full">
                  <SelectItem id="">—</SelectItem>
                  {complaints.map((complaint) => (
                    <SelectItem key={complaint.id} id={complaint.id}>{complaint.name}</SelectItem>
                  ))}
                </Select>
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Symptoms</label>
                <Input value={symptoms} onChange={(v: string) => setSymptoms(v)} />
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Observations</label>
                <Input value={observations} onChange={(v: string) => setObservations(v)} />
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Treatment</label>
                  <Input value={treatment} onChange={(v: string) => setTreatment(v)} />
                </div>
                <div>
                  <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Diagnosis</label>
                  <Input value={diagnosis} onChange={(v: string) => setDiagnosis(v)} />
                </div>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Referred To</label>
                  <Input value={referral} onChange={(v: string) => setReferral(v)} />
                </div>
                <div>
                  <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Follow-up Date</label>
                  <Input value={followUpDate} onChange={(v: string) => setFollowUpDate(v)} type="date" />
                </div>
              </div>
              {editingId && (
                <div>
                  <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Status</label>
                  <Select selectedKey={status} onSelectionChange={(key) => setStatus(key ? String(key) : "open")} className="w-full">
                    <SelectItem id="open">Open</SelectItem>
                    <SelectItem id="in_treatment">In Treatment</SelectItem>
                    <SelectItem id="referred">Referred</SelectItem>
                    <SelectItem id="closed">Closed</SelectItem>
                    <SelectItem id="cancelled">Cancelled</SelectItem>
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
                (!editingId && (!caseNumber.trim() || !studentId))
              }
              onClick={() => saveMutate.mutate()}
            >
              {editingId ? "Save Changes" : "Create Case"}
            </Button>
          )}
        </ModalFooter>
      </Modal>
    </div>
  );
}
