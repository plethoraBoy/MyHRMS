"use client";
import { useAuth } from "@/stores/auth-store";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  RiAddLine,
  RiDeleteBinLine,
  RiEditLine,
  RiEyeLine,
  RiStethoscopeLine,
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
import { PermissionGate } from "@workspace/ui/components/patterns/permission-gate";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { ProgressTrack } from "@workspace/ui/components/base/progress/progress";
import { formatDate } from "@workspace/shared/format";
import { PERMISSIONS } from "@workspace/shared/permissions";
import {
  useHealthCamps,
  useReportHealthCamps,
} from "@workspace/api-client/hooks";
import { useSchoolOptions } from "@/lib/use-school-options";
import { api } from "@workspace/api-client/client";
import { toast } from "@workspace/ui/components/base/toast/toast";

const STATUS_TONE: Record<string, "success" | "warning" | "danger" | "info" | "neutral"> = {
  scheduled: "info",
  in_progress: "warning",
  completed: "success",
  cancelled: "neutral",
};

const STATUS_LABEL: Record<string, string> = {
  scheduled: "Scheduled",
  in_progress: "In progress",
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

  const [institutionId, setInstitutionId] = useState<string | undefined>(undefined);
  const [yearId, setYearId] = useState<string | undefined>(undefined);
  const [statusFilter, setStatusFilter] = useState("all");

  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);
  const [search, setSearch] = useState("");

  const { data, isLoading, isError, refetch } = useHealthCamps({
    page,
    per_page: perPage,
    institution_id: institutionId,
    status: statusFilter === "all" ? undefined : statusFilter,
  });
  const total = data?.meta?.total ?? 0;
  const totalPages = Math.max(Math.ceil(total / perPage), 1);

  const { data: campReportData } = useReportHealthCamps({
    institution_id: institutionId,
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

  const { data: yearsData } = useQuery({
    queryKey: ["academic-years", institutionId],
    queryFn: () =>
      api.academicYears({ institution_id: institutionId as string, per_page: 100 }),
    enabled: Boolean(institutionId),
  });
  const yearNameById = useMemo(
    () => new Map((yearsData?.data ?? []).map((year) => [year.id, year.name])),
    [yearsData],
  );
  const schoolNameById = useMemo(
    () => new Map(schools.map((school) => [school.id, school.name])),
    [schools],
  );

  const filtersActive =
    Boolean(institutionId) || Boolean(yearId) || statusFilter !== "all" || search.trim() !== "";

  const clearFilters = () => {
    setInstitutionId(undefined);
    setYearId(undefined);
    setStatusFilter("all");
    setSearch("");
    setPage(1);
  };

  const needle = search.trim().toLowerCase();
  const allRows = (data?.data ?? []).filter(
    (camp) => !yearId || camp.academic_year_id === yearId,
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
  const [formYearId, setFormYearId] = useState("");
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
    setFormInstitutionId(institutionId ?? "");
    setName("");
    setCode("");
    setCampDate("");
    setStartTime("");
    setEndTime("");
    setLocation("");
    setStatus("scheduled");
    setFormYearId("");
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
    setFormYearId(row.academic_year_id ?? "");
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
        academic_year_id: formYearId || undefined,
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

  const permissions = user?.permissions ?? [];
  const canManage = permissions.includes(PERMISSIONS.schoolHealthCampsManage);

  const columns: DataTableColumn<any>[] = [
    {
      id: "name",
      isRowHeader: true,
      header: "Camp",
      cell: (row: any) => (
        <div className="min-w-0">
          <LinkButton
            variant="primary"
            size="small"
            onClick={() => openCamp(row, "view")}
            className="max-w-full truncate text-left"
          >
            {row.name}
          </LinkButton>
          {row.code ? (
            <p className="truncate font-mono text-caption-1-regular text-text-tertiary">{row.code}</p>
          ) : null}
        </div>
      ),
    },
    {
      id: "school",
      header: "School",
      cell: (row: any) =>
        row.institution_id ? (
          (schoolNameById.get(row.institution_id) ?? <span className="text-text-tertiary">–</span>)
        ) : (
          <span className="text-text-tertiary">–</span>
        ),
    },
    {
      id: "year",
      header: "Year",
      cell: (row: any) =>
        row.academic_year_id ? (
          (yearNameById.get(row.academic_year_id) ?? <span className="text-text-tertiary">–</span>)
        ) : (
          <span className="text-text-tertiary">–</span>
        ),
    },
    {
      id: "date",
      header: "Date",
      cell: (row: any) => (
        <span className="whitespace-nowrap">
          {formatDate(row.camp_date)}
          {row.start_time ? (
            <span className="block text-caption-1-regular text-text-tertiary">
              {String(row.start_time).slice(0, 5)}
              {row.end_time ? `–${String(row.end_time).slice(0, 5)}` : ""}
            </span>
          ) : null}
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
            <ProgressTrack percentage={pct} size="sm" className="w-24" />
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
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolHealthCampsView} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiEyeLine} aria-label={`View ${row.name}`} title={`View ${row.name}`} onClick={() => openCamp(row, "view")} />
          </PermissionGate>
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolHealthCampsManage} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiEditLine} aria-label={`Edit ${row.name}`} title={`Edit ${row.name}`} onClick={() => openCamp(row, "edit")} />
          </PermissionGate>
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolHealthCampsManage} fallback={null}>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiDeleteBinLine}
              aria-label={`Cancel ${row.name}`}
              title={`Cancel ${row.name}`}
              className="text-text-error-primary"
              disabled={row.status === "cancelled" || row.status === "completed"}
              onClick={() => {
                if (window.confirm("Cancel this health camp?")) cancelMutate.mutate(row.id);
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
        title="Health camps"
        description="Screening camps by institution, with participation and completion."
        actions={
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolHealthCampsManage} fallback={null}>
            <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openCreate}>
              New camp
            </Button>
          </PermissionGate>
        }
      />

      <DataTable
        aria-label="Health camps"
        columns={columns}
        rows={rows}
        rowId={(row: any) => row.id}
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
                placeholder="Search camps"
                aria-label="Search camps"
              />
            </div>
            <Select
              aria-label="Institution"
              selectedKey={institutionId ?? "all"}
              onSelectionChange={(key) => {
                setInstitutionId(key && String(key) !== "all" ? String(key) : undefined);
                setYearId(undefined);
                setPage(1);
              }}
              className="w-44"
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
              onSelectionChange={(key) => setYearId(key && String(key) !== "all" ? String(key) : undefined)}
              isDisabled={!institutionId}
              className="w-36"
            >
              <SelectItem id="all">All years</SelectItem>
              {(yearsData?.data ?? []).map((year) => (
                <SelectItem key={year.id} id={year.id}>
                  {year.name}
                </SelectItem>
              ))}
            </Select>
            <Select
              aria-label="Status"
              selectedKey={statusFilter}
              onSelectionChange={(key) => {
                setStatusFilter(key ? String(key) : "all");
                setPage(1);
              }}
              className="w-36"
            >
              <SelectItem id="all">All statuses</SelectItem>
              <SelectItem id="scheduled">Scheduled</SelectItem>
              <SelectItem id="in_progress">In progress</SelectItem>
              <SelectItem id="completed">Completed</SelectItem>
              <SelectItem id="cancelled">Cancelled</SelectItem>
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
              title="Could not load health camps"
              message="The health camps request failed. Check your connection and try again."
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
            icon={RiStethoscopeLine}
            title={filtersActive ? "No camps match these filters" : "No health camps yet"}
            body={
              filtersActive
                ? "Try a wider filter, or clear them to see everything."
                : "Schedule the first camp to start screening students in bulk."
            }
            action={
              filtersActive ? (
                <Button variant="secondary" size="small" onClick={clearFilters}>
                  Clear filters
                </Button>
              ) : canManage ? (
                <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openCreate}>
                  New camp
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
            <Pagination aria-label="Health camps pages" page={page} totalPages={totalPages} onChange={setPage} className="w-auto" />
          </div>
        }
      />

      {/* Create / edit / view modal */}
      <Drawer size="lg" isOpen={open} onOpenChange={setOpen}>
        <DrawerHeader
          title={viewMode ? "Health camp" : editingId ? "Edit health camp" : "New camp"}
          description={
            viewMode
              ? "Camp details and the students it covers."
              : "Pick the institution and class, then set the date and time."
          }
        />
        <DrawerBody className="flex flex-col gap-4 py-2">
          <Select
            label="Institution"
            selectedKey={formInstitutionId}
            onSelectionChange={(key) => {
              setFormInstitutionId(key ? String(key) : "");
              setFormYearId("");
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
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Camp name" isRequired value={name} onChange={(v: string) => setName(v)} isDisabled={viewMode} />
            <Input label="Code" value={code} onChange={(v: string) => setCode(v)} isDisabled={viewMode} />
          </div>
          <Input label="Camp date" isRequired value={campDate} onChange={(v: string) => setCampDate(v)} type="date" isDisabled={viewMode} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Start time" value={startTime} onChange={(v: string) => setStartTime(v)} type="time" isDisabled={viewMode} />
            <Input label="End time" value={endTime} onChange={(v: string) => setEndTime(v)} type="time" isDisabled={viewMode} />
          </div>
          <Input label="Location" value={location} onChange={(v: string) => setLocation(v)} isDisabled={viewMode} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Select label="Academic year" selectedKey={formYearId} onSelectionChange={(key) => setFormYearId(key ? String(key) : "")} className="w-full" isDisabled={viewMode}>
              <SelectItem id="">–</SelectItem>
              {(formYearsData?.data ?? []).map((year) => (
                <SelectItem key={year.id} id={year.id}>{year.name}</SelectItem>
              ))}
            </Select>
            <Select
              label="Class"
              selectedKey={classId}
              onSelectionChange={(key) => {
                setClassId(key ? String(key) : "");
                setSectionId("");
              }}
              className="w-full"
              isDisabled={viewMode}
            >
              <SelectItem id="">–</SelectItem>
              {(formClassesData?.data ?? []).map((klass) => (
                <SelectItem key={klass.id} id={klass.id}>{klass.name}</SelectItem>
              ))}
            </Select>
            <Select label="Section" selectedKey={sectionId} onSelectionChange={(key) => setSectionId(key ? String(key) : "")} className="w-full" isDisabled={viewMode}>
              <SelectItem id="">–</SelectItem>
              {(formSectionsData?.data ?? []).map((section) => (
                <SelectItem key={section.id} id={section.id}>{section.name}</SelectItem>
              ))}
            </Select>
          </div>
          <Select label="Status" selectedKey={status} onSelectionChange={(key) => setStatus(key as string)} className="w-full" isDisabled={viewMode}>
            <SelectItem id="scheduled">Scheduled</SelectItem>
            <SelectItem id="in_progress">In progress</SelectItem>
            <SelectItem id="completed">Completed</SelectItem>
            <SelectItem id="cancelled">Cancelled</SelectItem>
          </Select>
        </DrawerBody>
        <DrawerFooter>
          <Button variant="ghost" size="small" onClick={() => setOpen(false)}>
            {viewMode ? "Close" : "Cancel"}
          </Button>
          {viewMode && editingId && (status === "scheduled" || status === "in_progress") && (
            <PermissionGate permissions={permissions} require={PERMISSIONS.schoolHealthCampsManage} fallback={null}>
              <Button variant="primary" size="small" onClick={() => completeMutate.mutate(editingId)}>
                Mark completed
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
              {editingId ? "Save changes" : "Create camp"}
            </Button>
          )}
        </DrawerFooter>
      </Drawer>
    </div>
  );
}
