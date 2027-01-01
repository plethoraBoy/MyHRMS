"use client";
import { useAuth } from "@/stores/auth-store";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  RiAddLine,
  RiCloseCircleLine,
  RiDownloadLine,
  RiEditLine,
  RiEyeLine,
  RiTeamLine,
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
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { formatDate } from "@workspace/shared/format";
import { PERMISSIONS } from "@workspace/shared/permissions";
import type { OPCase } from "@workspace/shared/types";
import {
  useComplaints,
  useOPCases,
  useStudents,
} from "@workspace/api-client/hooks";
import { useSchoolOptions } from "@/lib/use-school-options";
import { api } from "@workspace/api-client/client";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { useDebouncedValue } from "@/lib/use-debounced-value";

function csvEscape(value: unknown): string {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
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

const STATUS_LABEL: Record<string, string> = {
  open: "Open",
  in_treatment: "In treatment",
  referred: "Referred",
  closed: "Closed",
  cancelled: "Cancelled",
};

export function OPCasesView() {
  const queryClient = useQueryClient();
  const user = useAuth((state) => state.user);
  const { data: schoolsData } = useSchoolOptions();
  const { data: studentsData } = useStudents({ per_page: 100 });
  const { data: complaintsData } = useComplaints({ per_page: 200 });
  const schools = schoolsData?.data ?? [];

  const [institutionId, setInstitutionId] = useState<string | undefined>(undefined);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search);

  const { data: classesData } = useQuery({
    queryKey: ["classes", institutionId],
    queryFn: () =>
      api.classes({ institution_id: institutionId as string, per_page: 100 }),
    enabled: Boolean(institutionId),
  });

  const { data, isLoading, isError, refetch } = useOPCases({
    page,
    per_page: perPage,
    institution_id: institutionId,
    from: from || undefined,
    to: to || undefined,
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
    () => new Map((classesData?.data ?? []).map((klass) => [klass.id, klass.name])),
    [classesData],
  );

  const rows = data?.data ?? [];
  const total = data?.meta?.total ?? rows.length;
  const totalPages = Math.max(Math.ceil(total / perPage), 1);

  const filtersActive = Boolean(institutionId) || from !== "" || to !== "" || search.trim() !== "";

  const clearFilters = () => {
    setInstitutionId(undefined);
    setFrom("");
    setTo("");
    setSearch("");
    setPage(1);
  };
  const applyPreset = (preset: "today" | "week" | "month") => {
    const now = new Date();
    const end = toISODate(now);
    let start = end;
    if (preset === "week") {
      const weekStart = new Date(now);
      weekStart.setDate(now.getDate() - ((now.getDay() + 6) % 7));
      start = toISODate(weekStart);
    } else if (preset === "month") {
      start = `${end.slice(0, 7)}-01`;
    }
    setFrom(start);
    setTo(end);
    setPage(1);
  };

  // Create / edit / view modal
  const todayISO = toISODate(new Date());
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState(false);
  const [viewing, setViewing] = useState<OPCase | null>(null);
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
  const [status, setStatus] = useState<OPCase["status"]>("open");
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

  const openEdit = (row: OPCase) => {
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

  const openView = (row: OPCase) => {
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
          status,
        });
      }
      return api.createOPCase(body);
    },
    onSuccess: () => {
      invalidate();
      setOpen(false);
      toast.success(editingId ? "OP case updated" : "OP case created");
    },
    onError: (err: unknown) => toast.error(errorMessage(err, "Failed to save OP case")),
  });

  const closeMutate = useMutation({
    mutationFn: (id: string) => api.closeOPCase(id),
    onSuccess: () => {
      invalidate();
      toast.success("OP case closed");
    },
    onError: (err: unknown) => toast.error(errorMessage(err, "Failed to close OP case")),
  });

  const downloadCase = (row: OPCase) => {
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

  const patientName = (row: OPCase) => {
    const student = studentById.get(row.student_id_ref);
    return student ? `${student.first_name} ${student.last_name}`.trim() : null;
  };

  const permissions = user?.permissions ?? [];
  const canManage = permissions.includes(PERMISSIONS.schoolOPCasesManage);

  const columns: DataTableColumn<OPCase>[] = [
    {
      id: "case_number",
      isRowHeader: true,
      header: "Case",
      cell: (row) => (
        <span className="whitespace-nowrap rounded-md border border-border-button-default bg-background-secondary-default px-1.5 py-0.5 font-mono text-caption-1-medium text-text-secondary">
          {row.case_number}
        </span>
      ),
    },
    {
      id: "date",
      header: "Date",
      cell: (row) => (
        <span className="flex flex-col whitespace-nowrap">
          <span className="text-body-2-medium text-text-primary">{formatDate(row.visit_date)}</span>
          <span className="text-caption-1-regular text-text-tertiary">
            {row.visit_time ? row.visit_time.slice(0, 5) : ""}
          </span>
        </span>
      ),
    },
    {
      id: "patient",
      header: "Patient",
      cell: (row) => (
        <div className="min-w-0">
          <p className="truncate text-text-primary">{patientName(row) ?? <span className="text-text-tertiary">–</span>}</p>
          <p className="text-caption-1-regular text-text-tertiary">Student</p>
        </div>
      ),
    },
    {
      id: "institution",
      header: "Institution",
      cell: (row) =>
        row.institution_id ? (
          (schoolNameById.get(row.institution_id) ?? <span className="text-text-tertiary">–</span>)
        ) : (
          <span className="text-text-tertiary">–</span>
        ),
    },
    {
      id: "class_group",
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
    {
      id: "complaints",
      header: "Complaint",
      cell: (row) =>
        row.complaint_id
          ? (complaintNameById.get(row.complaint_id) ?? row.symptoms ?? <span className="text-text-tertiary">–</span>)
          : (row.symptoms ?? <span className="text-text-tertiary">–</span>),
    },
    {
      id: "treatment",
      header: "Treatment",
      cell: (row) => row.treatment ?? <span className="text-text-tertiary">–</span>,
    },
    {
      id: "status",
      header: "Status",
      cell: (row) => (
        <StatusBadge tone={STATUS_TONE[row.status] ?? "neutral"}>
          {STATUS_LABEL[row.status] ?? row.status}
        </StatusBadge>
      ),
    },
    {
      id: "actions",
      header: "Actions",
      cell: (row) => (
        <div className="flex items-center justify-end gap-1">
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolOPCasesView} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiEyeLine} aria-label="View case" title="View case" onClick={() => openView(row)} />
          </PermissionGate>
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolOPCasesView} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiDownloadLine} aria-label="Download case" title="Download case" onClick={() => downloadCase(row)} />
          </PermissionGate>
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolOPCasesManage} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiEditLine} aria-label="Edit case" title="Edit case" onClick={() => openEdit(row)} />
          </PermissionGate>
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolOPCasesManage} fallback={null}>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiCloseCircleLine}
              aria-label="Close case"
              title="Close case"
              className="text-text-error-primary"
              disabled={row.status === "closed" || row.status === "cancelled"}
              onClick={() => {
                if (window.confirm("Close this OP case?")) closeMutate.mutate(row.id);
              }}
            />
          </PermissionGate>
        </div>
      ),
    },
  ];

  const students = studentsData?.data ?? [];
  const complaints = complaintsData?.data ?? [];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="OP cases"
        description="Outpatient visits logged by the health room, from opening to closure."
        actions={
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolOPCasesManage} fallback={null}>
            <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openCreate}>
              New case
            </Button>
          </PermissionGate>
        }
      />

      <DataTable
        aria-label="OP cases"
        columns={columns}
        rows={rows}
        rowId={(row) => row.id}
        isLoading={isLoading}
        onResetFilters={clearFilters}
        filtersActive={filtersActive}
        toolbar={
          <>
            <div className="w-full sm:w-52">
              <Input
                value={search}
                onChange={(value: string) => {
                  setSearch(value);
                  setPage(1);
                }}
                placeholder="Search cases"
                aria-label="Search cases"
              />
            </div>
            <Select
              aria-label="Institution"
              selectedKey={institutionId ?? "all"}
              onSelectionChange={(key) => {
                setInstitutionId(key && String(key) !== "all" ? String(key) : undefined);
                setPage(1);
              }}
              className="w-44"
            >
              <SelectItem id="all">All institutions</SelectItem>
              {schools.map((school) => (
                <SelectItem key={school.id} id={school.id}>{school.name}</SelectItem>
              ))}
            </Select>
            <Input value={from} onChange={(v: string) => { setFrom(v); setPage(1); }} type="date" aria-label="Date from" className="w-40" />
            <Input value={to} onChange={(v: string) => { setTo(v); setPage(1); }} type="date" aria-label="Date to" className="w-40" />
            <span className="flex flex-wrap items-center gap-1">
              <Button variant="secondary" size="xs" onClick={() => applyPreset("today")}>Today</Button>
              <Button variant="secondary" size="xs" onClick={() => applyPreset("week")}>This week</Button>
              <Button variant="secondary" size="xs" onClick={() => applyPreset("month")}>This month</Button>
            </span>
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
                  <SelectItem key={count} id={String(count)}>{count}</SelectItem>
                ))}
              </Select>
            </span>
          </>
        }
        error={
          isError ? (
            <ErrorState
              title="Could not load OP cases"
              message="The OP cases request failed. Check your connection and try again."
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
            icon={RiTeamLine}
            title={filtersActive ? "No cases match these filters" : "No OP cases yet"}
            body={
              filtersActive
                ? "Try a wider date range, or clear the filters to see everything."
                : "Open the first case when a student visits the health room."
            }
            action={
              filtersActive ? (
                <Button variant="secondary" size="small" onClick={clearFilters}>
                  Clear filters
                </Button>
              ) : canManage ? (
                <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openCreate}>
                  New case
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
            <Pagination aria-label="OP cases pages" page={page} totalPages={totalPages} onChange={setPage} className="w-auto" />
          </div>
        }
      />

      {/* Create / edit / view modal */}
      <Drawer size="lg" isOpen={open} onOpenChange={setOpen}>
        <DrawerHeader
          title={viewMode ? "OP case" : editingId ? "Edit OP case" : "New OP case"}
          description={
            viewMode
              ? "The full record for this visit."
              : "Log the visit, complaint and any treatment given."
          }
        />
        <DrawerBody className="flex flex-col gap-4 py-2">
          {viewMode && viewing ? (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-3">
                <span className="rounded-md border border-border-button-default bg-background-secondary-default px-1.5 py-0.5 font-mono text-caption-1-medium text-text-secondary">
                  {viewing.case_number}
                </span>
                <StatusBadge tone={STATUS_TONE[viewing.status] ?? "neutral"}>
                  {STATUS_LABEL[viewing.status] ?? viewing.status}
                </StatusBadge>
              </div>
              <dl className="grid grid-cols-2 gap-3 text-body-2-regular sm:grid-cols-3">
                <div><dt className="text-caption-1-semibold text-text-tertiary">Date</dt><dd className="text-text-primary">{formatDate(viewing.visit_date)}{viewing.visit_time ? ` · ${viewing.visit_time.slice(0, 5)}` : ""}</dd></div>
                <div><dt className="text-caption-1-semibold text-text-tertiary">Patient</dt><dd className="text-text-primary">{patientName(viewing) ?? "–"}</dd></div>
                <div><dt className="text-caption-1-semibold text-text-tertiary">Institution</dt><dd className="text-text-primary">{viewing.institution_id ? (schoolNameById.get(viewing.institution_id) ?? "–") : "–"}</dd></div>
                <div><dt className="text-caption-1-semibold text-text-tertiary">Priority</dt><dd className="text-text-primary">{viewing.priority}</dd></div>
                <div><dt className="text-caption-1-semibold text-text-tertiary">Complaint</dt><dd className="text-text-primary">{viewing.complaint_id ? (complaintNameById.get(viewing.complaint_id) ?? viewing.symptoms ?? "–") : (viewing.symptoms ?? "–")}</dd></div>
                <div><dt className="text-caption-1-semibold text-text-tertiary">Treatment</dt><dd className="text-text-primary">{viewing.treatment ?? "–"}</dd></div>
                <div><dt className="text-caption-1-semibold text-text-tertiary">Diagnosis</dt><dd className="text-text-primary">{viewing.diagnosis ?? "–"}</dd></div>
                <div><dt className="text-caption-1-semibold text-text-tertiary">Referred to</dt><dd className="text-text-primary">{viewing.referred_to ?? "–"}</dd></div>
                <div><dt className="text-caption-1-semibold text-text-tertiary">Follow-up</dt><dd className="text-text-primary">{viewing.follow_up_date ? formatDate(viewing.follow_up_date) : "–"}</dd></div>
              </dl>
              {viewing.observations && (
                <div>
                  <p className="text-caption-1-semibold text-text-tertiary">Observations</p>
                  <p className="text-body-2-regular text-text-primary">{viewing.observations}</p>
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {!editingId && (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Input label="Case number" isRequired value={caseNumber} onChange={(v: string) => setCaseNumber(v)} placeholder="OP-2026-0001" />
                  <Select label="Student" isRequired selectedKey={studentId} onSelectionChange={(key) => setStudentId(key ? String(key) : "")} className="w-full">
                    <SelectItem id="">Select student</SelectItem>
                    {students.map((student) => (
                      <SelectItem key={student.id} id={student.id}>
                        {student.first_name} {student.last_name} ({student.student_id})
                      </SelectItem>
                    ))}
                  </Select>
                </div>
              )}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <Input label="Visit date" value={visitDate} onChange={(v: string) => setVisitDate(v)} type="date" />
                <Input label="Visit time" value={visitTime} onChange={(v: string) => setVisitTime(v)} type="time" />
                <Select label="Priority" selectedKey={priority} onSelectionChange={(key) => setPriority(key ? String(key) : "normal")} className="w-full">
                  <SelectItem id="low">Low</SelectItem>
                  <SelectItem id="normal">Normal</SelectItem>
                  <SelectItem id="urgent">Urgent</SelectItem>
                  <SelectItem id="emergency">Emergency</SelectItem>
                </Select>
              </div>
              <Select label="Complaint" selectedKey={complaintId} onSelectionChange={(key) => setComplaintId(key ? String(key) : "")} className="w-full">
                <SelectItem id="">–</SelectItem>
                {complaints.map((complaint) => (
                  <SelectItem key={complaint.id} id={complaint.id}>{complaint.name}</SelectItem>
                ))}
              </Select>
              <Input label="Symptoms" value={symptoms} onChange={(v: string) => setSymptoms(v)} />
              <Input label="Observations" value={observations} onChange={(v: string) => setObservations(v)} />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Input label="Treatment" value={treatment} onChange={(v: string) => setTreatment(v)} />
                <Input label="Diagnosis" value={diagnosis} onChange={(v: string) => setDiagnosis(v)} />
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Input label="Referred to" value={referral} onChange={(v: string) => setReferral(v)} />
                <Input label="Follow-up date" value={followUpDate} onChange={(v: string) => setFollowUpDate(v)} type="date" />
              </div>
              {editingId && (
                <Select label="Status" selectedKey={status} onSelectionChange={(key) => setStatus(key ? (String(key) as OPCase["status"]) : "open")} className="w-full">
                  <SelectItem id="open">Open</SelectItem>
                  <SelectItem id="in_treatment">In treatment</SelectItem>
                  <SelectItem id="referred">Referred</SelectItem>
                  <SelectItem id="closed">Closed</SelectItem>
                  <SelectItem id="cancelled">Cancelled</SelectItem>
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
                (!editingId && (!caseNumber.trim() || !studentId))
              }
              onClick={() => saveMutate.mutate()}
            >
              {editingId ? "Save changes" : "Create case"}
            </Button>
          )}
        </DrawerFooter>
      </Drawer>
    </div>
  );
}
