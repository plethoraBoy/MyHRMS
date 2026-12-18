"use client";
import { useAuth } from "@/stores/auth-store";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  RiAddLine,
  RiCloseLine,
  RiDeleteBinLine,
  RiEditLine,
  RiEyeLine,
  RiFilter3Line,
  RiStethoscopeLine,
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
  useHealthCamps,
  useReportHealthCamps,
  useSchools,
} from "@workspace/api-client/hooks";
import { useSchoolOptions } from "@/lib/use-school-options";
import { api } from "@workspace/api-client/client";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { cx } from "@workspace/ui/utils/cx";

const STATUS_TONE: Record<string, "success" | "warning" | "danger" | "info" | "neutral"> = {
  scheduled: "info",
  in_progress: "warning",
  completed: "success",
  cancelled: "neutral",
};

const STATUS_LABEL: Record<string, string> = {
  scheduled: "Scheduled",
  in_progress: "In Progress",
  completed: "Completed",
  cancelled: "Cancelled",
};

interface CampReportRow {
  camp_id: string;
  total_participants: number;
  screened: number;
}

export function HealthCampsView() {
  const queryClient = useQueryClient();
  const user = useAuth((state) => state.user);
  const { data: schoolsData } = useSchoolOptions();
  const schools = schoolsData?.data ?? [];

  const [draftInstitutionId, setDraftInstitutionId] = useState<string | undefined>(undefined);
  const [draftYearId, setDraftYearId] = useState<string | undefined>(undefined);
  const [draftStatus, setDraftStatus] = useState("all");
  const [appliedInstitutionId, setAppliedInstitutionId] = useState<string | undefined>(undefined);
  const [appliedYearId, setAppliedYearId] = useState<string | undefined>(undefined);

  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);
  const [search, setSearch] = useState("");

  const { data, isLoading } = useHealthCamps({
    page,
    per_page: perPage,
    institution_id: appliedInstitutionId,
    status: draftStatus === "all" ? undefined : draftStatus,
  });
  const total = data?.meta?.total ?? 0;
  const totalPages = Math.max(Math.ceil(total / perPage), 1);

  const { data: campReportData } = useReportHealthCamps({
    institution_id: appliedInstitutionId,
  });
  const progressByCampId = useMemo(() => {
    const map = new Map<string, { screened: number; total: number }>();
    for (const row of (campReportData?.data ?? []) as unknown as CampReportRow[]) {
      map.set(row.camp_id, {
        screened: Number(row.screened ?? 0),
        total: Number(row.total_participants ?? 0),
      });
    }
    return map;
  }, [campReportData]);

  const { data: draftYearsData } = useQuery({
    queryKey: ["academic-years", draftInstitutionId],
    queryFn: () =>
      api.academicYears({ institution_id: draftInstitutionId as string, per_page: 100 }),
    enabled: Boolean(draftInstitutionId),
  });
  const academicYears = draftYearsData?.data ?? [];
  const { data: appliedYearsData } = useQuery({
    queryKey: ["academic-years", appliedInstitutionId],
    queryFn: () =>
      api.academicYears({ institution_id: appliedInstitutionId as string, per_page: 100 }),
    enabled: Boolean(appliedInstitutionId),
  });
  const yearNameById = useMemo(
    () => new Map((appliedYearsData?.data ?? []).map((year) => [year.id, year.name])),
    [appliedYearsData],
  );
  const schoolNameById = useMemo(
    () => new Map(schools.map((school) => [school.id, school.name])),
    [schools],
  );

  const applyFilters = () => {
    setAppliedInstitutionId(draftInstitutionId);
    setAppliedYearId(draftYearId);
    setPage(1);
  };
  const clearFilters = () => {
    setDraftInstitutionId(undefined);
    setDraftYearId(undefined);
    setDraftStatus("all");
    setAppliedInstitutionId(undefined);
    setAppliedYearId(undefined);
    setSearch("");
    setPage(1);
  };

  const needle = search.trim().toLowerCase();
  const allRows = (data?.data ?? []).filter(
    (camp) => !appliedYearId || camp.academic_year_id === appliedYearId,
  );
  const rows = (
    needle
      ? allRows.filter(
          (camp) =>
            camp.name.toLowerCase().includes(needle) ||
            camp.code.toLowerCase().includes(needle),
        )
      : allRows
  ).map((camp) => ({ ...camp }));

  // Create / edit / view modal
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState(false);
  const [formInstitutionId, setFormInstitutionId] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [campDate, setCampDate] = useState("");
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [location, setLocation] = useState("");
  const [status, setStatus] = useState("scheduled");
  const [yearId, setYearId] = useState("");
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");

  const { data: formYearsData } = useQuery({
    queryKey: ["academic-years", formInstitutionId],
    queryFn: () => api.academicYears({ institution_id: formInstitutionId, per_page: 100 }),
    enabled: Boolean(formInstitutionId),
  });
  const { data: formClassesData } = useQuery({
    queryKey: ["classes", formInstitutionId],
    queryFn: () => api.classes({ institution_id: formInstitutionId, per_page: 100 }),
    enabled: Boolean(formInstitutionId),
  });
  const { data: formSectionsData } = useQuery({
    queryKey: ["sections", classId],
    queryFn: () => api.sections({ class_id: classId, per_page: 100 }),
    enabled: Boolean(classId),
  });

  const openCreate = () => {
    setEditingId(null);
    setViewMode(false);
    setFormInstitutionId(appliedInstitutionId ?? "");
    setName("");
    setCode("");
    setCampDate("");
    setStartTime("");
    setEndTime("");
    setLocation("");
    setStatus("scheduled");
    setYearId("");
    setClassId("");
    setSectionId("");
    setOpen(true);
  };

  const openCamp = (row: any, mode: "view" | "edit") => {
    setEditingId(row.id);
    setViewMode(mode === "view");
    setFormInstitutionId(row.institution_id ?? "");
    setName(row.name ?? "");
    setCode(row.code ?? "");
    setCampDate(row.camp_date ?? "");
    setStartTime(row.start_time ?? "");
    setEndTime(row.end_time ?? "");
    setLocation(row.location ?? "");
    setStatus(row.status ?? "scheduled");
    setYearId(row.academic_year_id ?? "");
    setClassId(row.class_id ?? "");
    setSectionId(row.section_id ?? "");
    setOpen(true);
  };

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["health-camps"] });

  const saveMutate = useMutation({
    mutationFn: () => {
      const body = {
        name: name.trim(),
        code: code.trim(),
        camp_date: campDate,
        start_time: startTime || undefined,
        end_time: endTime || undefined,
        location: location.trim() || undefined,
        academic_year_id: yearId || undefined,
        class_id: classId || undefined,
        section_id: sectionId || undefined,
      };
      return editingId
        ? api.updateHealthCamp(editingId, {
            ...body,
            status: status as "scheduled" | "in_progress" | "completed" | "cancelled",
          })
        : api.createHealthCamp({ institution_id: formInstitutionId, ...body });
    },
    onSuccess: () => {
      invalidate();
      setOpen(false);
      toast.success(editingId ? "Health camp updated" : "Health camp created");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to save health camp"),
  });

  const completeMutate = useMutation({
    mutationFn: (id: string) => api.completeHealthCamp(id),
    onSuccess: () => {
      invalidate();
      setOpen(false);
      toast.success("Health camp completed");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to complete health camp"),
  });

  const cancelMutate = useMutation({
    mutationFn: (id: string) => api.updateHealthCamp(id, { status: "cancelled" }),
    onSuccess: () => {
      invalidate();
      toast.success("Health camp cancelled");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to cancel health camp"),
  });

  const columns: DataTableColumn<any>[] = [
    {
      id: "name", isRowHeader: true,
      header: "Camp Name",
      cell: (row: any) => (
        <button
          type="button"
          onClick={() => openCamp(row, "view")}
          className="rounded-sm text-body-2-medium text-accent-600 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-border-focus-ring"
        >
          {row.name}
        </button>
      ),
    },
    {
      id: "school",
      header: "School",
      cell: (row: any) =>
        row.institution_id ? (
          (schoolNameById.get(row.institution_id) ?? <span className="text-text-tertiary">-</span>)
        ) : (
          <span className="text-text-tertiary">-</span>
        ),
    },
    {
      id: "year",
      header: "Year",
      cell: (row: any) =>
        row.academic_year_id ? (
          (yearNameById.get(row.academic_year_id) ?? <span className="text-text-tertiary">-</span>)
        ) : (
          <span className="text-text-tertiary">-</span>
        ),
    },
    {
      id: "dates",
      header: "Dates",
      cell: (row: any) => (
        <span className="whitespace-nowrap">
          {formatDate(row.camp_date)}
          {row.end_time ? ` – ${formatDate(row.camp_date)}` : ""}
        </span>
      ),
    },
    {
      id: "progress",
      header: "Progress",
      cell: (row: any) => {
        const progress = progressByCampId.get(row.id);
        const screened = progress?.screened ?? 0;
        const totalParticipants = progress?.total ?? 0;
        const pct =
          totalParticipants > 0 ? Math.round((screened / totalParticipants) * 100) : 0;
        return (
          <span className="flex items-center gap-2">
            <span className="h-2 w-28 overflow-hidden rounded-full bg-chart-track">
              <span
                className="block h-full rounded-full bg-accent-600"
                style={{ width: `${Math.min(pct, 100)}%` }}
              />
            </span>
            <span className="whitespace-nowrap text-caption-1-regular text-text-secondary tabular-nums">
              {screened}/{totalParticipants} ({pct}%)
            </span>
          </span>
        );
      },
    },
    {
      id: "status",
      header: "Status",
      cell: (row: any) => (
        <StatusBadge tone={STATUS_TONE[row.status] ?? "neutral"}>
          {STATUS_LABEL[row.status] ?? row.status}
        </StatusBadge>
      ),
    },
    {
      id: "actions",
      header: "Actions",
      cell: (row: any) => (
        <div className="flex items-center justify-end gap-1">
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolHealthCampsView} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiEyeLine} aria-label={`View ${row.name}`} title={`View ${row.name}`} onClick={() => openCamp(row, "view")} />
          </PermissionGate>
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolHealthCampsManage} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiEditLine} aria-label={`Edit ${row.name}`} title={`Edit ${row.name}`} onClick={() => openCamp(row, "edit")} />
          </PermissionGate>
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolHealthCampsManage} fallback={null}>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiDeleteBinLine}
              aria-label={`Cancel ${row.name}`}
              title={`Cancel ${row.name}`}
              className="text-text-error-primary"
              onClick={() => {
                if (window.confirm("Cancel this health camp?")) cancelMutate.mutate(row.id);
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
    <div className="flex flex-col gap-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="flex items-center gap-2 text-title-2-semibold text-text-primary">
          <RiStethoscopeLine className="size-6 text-accent-600" aria-hidden />
          Health Camps
        </h1>
        <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolHealthCampsManage} fallback={null}>
          <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openCreate}>
            New Camp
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
            <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Status</label>
            <Select
              aria-label="Status"
              selectedKey={draftStatus}
              onSelectionChange={(key) => setDraftStatus(key ? String(key) : "all")}
              className="w-full"
            >
              <SelectItem id="all">All</SelectItem>
              <SelectItem id="scheduled">Scheduled</SelectItem>
              <SelectItem id="in_progress">In Progress</SelectItem>
              <SelectItem id="completed">Completed</SelectItem>
              <SelectItem id="cancelled">Cancelled</SelectItem>
            </Select>
          </div>
          <div className="flex items-end gap-2">
            <Button variant="primary" size="small" leadingIcon={RiFilter3Line} onClick={applyFilters}>
              Filter
            </Button>
            <Button
              variant="secondary"
              size="small"
              onClick={() => {
                setDraftInstitutionId(undefined);
                setDraftYearId(undefined);
                setDraftStatus("all");
                setAppliedInstitutionId(undefined);
                setAppliedYearId(undefined);
                setSearch("");
                setPage(1);
              }}
            >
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
                placeholder="Search camps..."
                aria-label="Search camps"
              />
            </div>
          </div>

          {isLoading ? (
            <div className="flex h-64 items-center justify-center text-body-regular text-text-tertiary">
              Loading…
            </div>
          ) : (
            <DataTable flush
              aria-label="Health Camps"
              columns={columns}
              rows={rows}
              rowId={(row: any) => row.id}
              empty={<EmptyState title="No health camps" body="Create your first health camp." />}
            />
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-body-2-regular text-text-secondary">
              {total === 0
                ? "Showing 0 of 0 entries"
                : `Showing ${(page - 1) * perPage + 1} to ${Math.min(page * perPage, total)} of ${total} ${total === 1 ? "entry" : "entries"}`}
            </p>
            <nav aria-label="Health camps pages" className="flex items-center gap-1.5">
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
        <ModalHeader title={viewMode ? "View Health Camp" : editingId ? "Edit Health Camp" : "New Camp"}>
          <div className="space-y-4">
            <div>
              <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Institution</label>
              <Select
                selectedKey={formInstitutionId}
                onSelectionChange={(key) => {
                  setFormInstitutionId(key ? String(key) : "");
                  setYearId("");
                  setClassId("");
                  setSectionId("");
                }}
                className="w-full"
                isDisabled={viewMode || Boolean(editingId)}
              >
                <SelectItem id="">Select institution</SelectItem>
                {schools.map((school) => (
                  <SelectItem key={school.id} id={school.id}>
                    {school.name}
                  </SelectItem>
                ))}
              </Select>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Camp Name *</label>
                <Input value={name} onChange={(v: string) => setName(v)} isDisabled={viewMode} />
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Code</label>
                <Input value={code} onChange={(v: string) => setCode(v)} isDisabled={viewMode} />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Camp Date *</label>
              <Input value={campDate} onChange={(v: string) => setCampDate(v)} type="date" isDisabled={viewMode} />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Start Time</label>
                <Input value={startTime} onChange={(v: string) => setStartTime(v)} type="time" isDisabled={viewMode} />
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">End Time</label>
                <Input value={endTime} onChange={(v: string) => setEndTime(v)} type="time" isDisabled={viewMode} />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Location</label>
              <Input value={location} onChange={(v: string) => setLocation(v)} isDisabled={viewMode} />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Academic Year</label>
                <Select selectedKey={yearId} onSelectionChange={(key) => setYearId(key ? String(key) : "")} className="w-full" isDisabled={viewMode}>
                  <SelectItem id="">—</SelectItem>
                  {(formYearsData?.data ?? []).map((year) => (
                    <SelectItem key={year.id} id={year.id}>{year.name}</SelectItem>
                  ))}
                </Select>
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Class</label>
                <Select
                  selectedKey={classId}
                  onSelectionChange={(key) => {
                    setClassId(key ? String(key) : "");
                    setSectionId("");
                  }}
                  className="w-full"
                  isDisabled={viewMode}
                >
                  <SelectItem id="">—</SelectItem>
                  {(formClassesData?.data ?? []).map((klass) => (
                    <SelectItem key={klass.id} id={klass.id}>{klass.name}</SelectItem>
                  ))}
                </Select>
              </div>
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Section</label>
                <Select selectedKey={sectionId} onSelectionChange={(key) => setSectionId(key ? String(key) : "")} className="w-full" isDisabled={viewMode}>
                  <SelectItem id="">—</SelectItem>
                  {(formSectionsData?.data ?? []).map((section) => (
                    <SelectItem key={section.id} id={section.id}>{section.name}</SelectItem>
                  ))}
                </Select>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Status</label>
              <Select selectedKey={status} onSelectionChange={(key) => setStatus(key as string)} className="w-full" isDisabled={viewMode}>
                <SelectItem id="scheduled">Scheduled</SelectItem>
                <SelectItem id="in_progress">In Progress</SelectItem>
                <SelectItem id="completed">Completed</SelectItem>
                <SelectItem id="cancelled">Cancelled</SelectItem>
              </Select>
            </div>
          </div>
        </ModalHeader>
        <ModalFooter>
          <Button variant="ghost" size="small" onClick={() => setOpen(false)}>
            {viewMode ? "Close" : "Cancel"}
          </Button>
          {viewMode && editingId && (status === "scheduled" || status === "in_progress") && (
            <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolHealthCampsManage} fallback={null}>
              <Button variant="primary" size="small" onClick={() => completeMutate.mutate(editingId)}>
                Mark Completed
              </Button>
            </PermissionGate>
          )}
          {!viewMode && (
            <Button
              variant="primary"
              size="small"
              disabled={!formInstitutionId || !name.trim() || !campDate || saveMutate.isPending}
              onClick={() => saveMutate.mutate()}
            >
              {editingId ? "Save Changes" : "Create Camp"}
            </Button>
          )}
        </ModalFooter>
      </Modal>
    </div>
  );
}
