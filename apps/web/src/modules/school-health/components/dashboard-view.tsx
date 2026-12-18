"use client";

import { useMemo, useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  RiAlertLine,
  RiBuilding2Line,
  RiCalendarCheckLine,
  RiCalendarLine,
  RiCapsuleLine,
  RiClipboardLine,
  RiFileCheckLine,
  RiFilter3Line,
  RiGraduationCapLine,
  RiHeartPulseLine,
  RiHourglassLine,
  RiUserHeartLine,
} from "@/lib/icons";
import { useInView } from "@/lib/use-in-view";
import { useSchoolOptions } from "@/lib/use-school-options";
import { useAuth } from "@/stores/auth-store";
import { SCHOOL_HEALTH_LABEL } from "@/lib/navigation";

import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { DataTable } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { LineChart } from "@workspace/ui/components/application/charts/charts/revenue-charts";
import { BarList } from "@workspace/ui/components/application/charts/charts/traffic-charts";
import { chartColor } from "@workspace/ui/components/application/charts/chart-utils";
import { formatDate } from "@workspace/shared/format";
import { hasPermission, PERMISSIONS } from "@workspace/shared/permissions";
import { cx } from "@workspace/ui/utils/cx";
import { api } from "@workspace/api-client/client";
import {
  useComplaints,
  useHealthCamps,
  useOPCases,
  useReportHealthCamps,
  useReportHealthRoom,
  useReportInstitutionTypes,
  useReportMedicines,
  useSchoolDashboard,
  useStudents,
} from "@workspace/api-client/hooks";

interface InstitutionVisitRow {
  institution_name: string;
  total_op_cases: number;
}

interface HealthRoomRow {
  date: string;
  op_cases_opened: number;
  op_cases_closed: number;
}

interface MedicineFlagRow {
  medicine_name: string;
  category?: string | null;
  total_stock: number;
  min_threshold: number;
  is_low_stock: boolean;
  expiring_soon: boolean;
}

interface CampCompletionRow {
  camp_id: string;
  camp_name: string;
  total_participants: number;
  screened: number;
}

function toISODate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function KpiCard({
  label,
  value,
  sub,
  icon: Icon,
  tone = "default",
}: {
  label: string;
  value: number | string;
  sub?: string;
  icon: ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;
  tone?: "default" | "success" | "danger";
}) {
  return (
    <SectionCard className="p-4 sm:p-5">
      <div className="flex items-center gap-4">
        <span
          className={cx(
            "flex size-11 shrink-0 items-center justify-center rounded-xl",
            tone === "danger" ? "bg-background-secondary-default" : "bg-accent-100",
          )}
        >
          <Icon
            className={cx(
              "size-5 shrink-0",
              tone === "danger"
                ? "text-text-error-primary"
                : tone === "success"
                  ? "text-state-success-text"
                  : "text-accent-600",
            )}
            aria-hidden
          />
        </span>
        <div className="min-w-0">
          <p className="text-title-2-semibold text-text-primary">{value}</p>
          <p className="truncate text-caption-1-regular text-text-tertiary">
            {label}
            {sub && <span className="text-state-success-text"> ({sub})</span>}
          </p>
        </div>
      </div>
    </SectionCard>
  );
}

function ComplaintDonut({
  data,
}: {
  data: { label: string; value: number }[];
}) {
  const total = data.reduce((sum, item) => sum + item.value, 0);
  if (total === 0) {
    return (
      <p className="py-10 text-center text-body-regular text-text-tertiary">
        No complaints recorded yet.
      </p>
    );
  }
  const radius = 70;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  const segments = data.map((item, index) => {
    const length = (item.value / total) * circumference;
    const segment = {
      ...item,
      color: chartColor(index),
      dash: `${Math.max(length - 2, 0)} ${circumference - Math.max(length - 2, 0)}`,
      shift: -offset,
    };
    offset += length;
    return segment;
  });
  return (
    <div className="flex flex-col items-center gap-5">
      <svg viewBox="0 0 180 180" className="size-48" role="img" aria-label="Complaint distribution chart">
        <g transform="rotate(-90 90 90)">
          {segments.map((segment) => (
            <circle
              key={segment.label}
              cx="90"
              cy="90"
              r={radius}
              fill="none"
              strokeWidth="26"
              stroke={segment.color}
              strokeDasharray={segment.dash}
              strokeDashoffset={segment.shift}
            />
          ))}
        </g>
        <text x="90" y="86" textAnchor="middle" className="fill-text-primary text-title-2-semibold">
          {total}
        </text>
        <text x="90" y="104" textAnchor="middle" className="fill-text-tertiary text-caption-1-regular">
          complaints
        </text>
      </svg>
      <ul className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5">
        {segments.map((segment) => (
          <li key={segment.label} className="flex items-center gap-1.5 text-caption-1-regular text-text-secondary">
            <span
              aria-hidden
              className="size-2.5 shrink-0 rounded-[3px]"
              style={{ backgroundColor: segment.color }}
            />
            {segment.label} · {segment.value}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SchoolHealthDashboardView() {
  const permissions = useAuth((state) => state.user?.permissions) ?? [];
  const can = (permission: string) => hasPermission(permissions, permission);
  const { data: dashboardRes, isError: dashboardError, refetch: refetchDashboard } = useSchoolDashboard();
  const dashboard = dashboardRes?.data;
  // Everything below the charts only loads once the user scrolls near it.
  const belowFold = useInView<HTMLDivElement>();
  const { data: schoolsData } = useSchoolOptions();
  const schools = schoolsData?.data ?? [];
  const { data: complaintsData } = useComplaints(
    { per_page: 200 },
    belowFold.inView && can(PERMISSIONS.schoolComplaintsView),
  );
  const { data: studentsData } = useStudents(
    { per_page: 100 },
    belowFold.inView && can(PERMISSIONS.schoolStudentsView),
  );
  const { data: campsData } = useHealthCamps(
    { per_page: 100 },
    belowFold.inView && can(PERMISSIONS.schoolHealthCampsView),
  );

  // Filters: draft selection in the card, committed on Apply. Reports that
  // accept institution_id refetch with it; OP-derived lists filter locally.
  const [draftInstitutionId, setDraftInstitutionId] = useState<string | undefined>(undefined);
  const [draftYearId, setDraftYearId] = useState<string | undefined>(undefined);
  const [appliedInstitutionId, setAppliedInstitutionId] = useState<string | undefined>(undefined);
  const [appliedYearId, setAppliedYearId] = useState<string | undefined>(undefined);

  // Aggregates (complaints, frequent visitors, recent) use a bounded
  // 200-case server fetch; today/month KPIs come from the trend report.
  const { data: opCasesData, isLoading: opLoading, isError: opError, refetch: refetchOpCases } = useOPCases(
    {
      per_page: 200,
      institution_id: appliedInstitutionId,
    },
    belowFold.inView && can(PERMISSIONS.schoolOPCasesView),
  );

  const { data: yearsData } = useQuery({
    queryKey: ["academic-years", draftInstitutionId],
    queryFn: () =>
      api.academicYears({ institution_id: draftInstitutionId as string, per_page: 100 }),
    enabled: Boolean(draftInstitutionId),
  });
  const academicYears = yearsData?.data ?? [];

  const { data: classesData } = useQuery({
    queryKey: ["classes", appliedInstitutionId],
    queryFn: () =>
      api.classes({ institution_id: appliedInstitutionId as string, per_page: 100 }),
    enabled: Boolean(appliedInstitutionId),
  });

  const today = toISODate(new Date());
  const thirtyDaysAgo = toISODate(new Date(Date.now() - 29 * 86_400_000));
  const { data: trendData, isLoading: trendLoading, isError: trendError, refetch: refetchTrend } = useReportHealthRoom(
    {
      from: thirtyDaysAgo < `${today.slice(0, 7)}-01` ? thirtyDaysAgo : `${today.slice(0, 7)}-01`,
      to: today,
    },
    can(PERMISSIONS.schoolHealthRecordsView),
  );
  const { data: institutionData, isLoading: institutionLoading, isError: institutionError, refetch: refetchInstitutions } =
    useReportInstitutionTypes(
      { institution_id: appliedInstitutionId },
      can(PERMISSIONS.schoolReportsView),
    );
  const { data: campReportData, isLoading: campReportLoading, isError: campReportError, refetch: refetchCampReport } = useReportHealthCamps(
    { institution_id: appliedInstitutionId },
    belowFold.inView && can(PERMISSIONS.schoolHealthCampsView),
  );
  const { data: medicineData, isLoading: medicineLoading, isError: medicineError, refetch: refetchMedicines } = useReportMedicines(
    {},
    belowFold.inView && can(PERMISSIONS.schoolMedicinesView),
  );

  const schoolNameById = useMemo(
    () => new Map(schools.map((school) => [school.id, school.name])),
    [schools],
  );
  const studentById = useMemo(
    () => new Map((studentsData?.data ?? []).map((student) => [student.id, student])),
    [studentsData],
  );
  const classNameById = useMemo(
    () => new Map((classesData?.data ?? []).map((klass) => [klass.id, klass.name])),
    [classesData],
  );
  const complaintNameById = useMemo(
    () => new Map((complaintsData?.data ?? []).map((complaint) => [complaint.id, complaint.name])),
    [complaintsData],
  );
  const campById = useMemo(
    () => new Map((campsData?.data ?? []).map((camp) => [camp.id, camp])),
    [campsData],
  );

  const allOpCases = opCasesData?.data ?? [];
  const filteredOpCases = allOpCases;

  const trendRawRows = (trendData?.data ?? []) as unknown as HealthRoomRow[];
  const todayOps = trendRawRows
    .filter((row) => row.date.slice(0, 10) === today)
    .reduce((sum, row) => sum + Number(row.op_cases_opened ?? 0), 0);
  const monthOps = trendRawRows
    .filter((row) => row.date.slice(0, 7) === today.slice(0, 7))
    .reduce((sum, row) => sum + Number(row.op_cases_opened ?? 0), 0);

  const assessedPercent =
    dashboard && dashboard.total_students > 0
      ? `${((dashboard.students_screened / dashboard.total_students) * 100).toFixed(1)}%`
      : undefined;

  const trendPoints = ((trendData?.data ?? []) as unknown as HealthRoomRow[]).map((row) => ({
    label: new Date(`${row.date.slice(0, 10)}T00:00:00`).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    }),
    opened: Number(row.op_cases_opened ?? 0),
    closed: Number(row.op_cases_closed ?? 0),
  }));

  const institutionBars = (
    (institutionData?.data ?? []) as unknown as InstitutionVisitRow[]
  ).map((row) => ({
    label: row.institution_name,
    value: Number(row.total_op_cases ?? 0),
  }));

  const recentOpCases = [...filteredOpCases]
    .sort((a, b) => b.visit_date.localeCompare(a.visit_date))
    .slice(0, 8);

  const flaggedMedicines = (
    (medicineData?.data ?? []) as unknown as MedicineFlagRow[]
  ).filter((row) => row.is_low_stock || row.expiring_soon);

  const complaintCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const opCase of filteredOpCases) {
      const label = opCase.complaint_id
        ? (complaintNameById.get(opCase.complaint_id) ?? opCase.symptoms ?? "Unspecified")
        : (opCase.symptoms ?? "Unspecified");
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value);
  }, [filteredOpCases, complaintNameById]);

  const frequentVisitors = useMemo(() => {
    const counts = new Map<string, number>();
    for (const opCase of filteredOpCases) {
      counts.set(opCase.student_id_ref, (counts.get(opCase.student_id_ref) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([studentId, visits]) => ({ studentId, visits }))
      .sort((a, b) => b.visits - a.visits)
      .slice(0, 8);
  }, [filteredOpCases]);

  const campCompletion = (
    (campReportData?.data ?? []) as unknown as CampCompletionRow[]
  ).filter((row) => {
    if (!appliedYearId) return true;
    return campById.get(row.camp_id)?.academic_year_id === appliedYearId;
  });

  const applyFilters = () => {
    setAppliedInstitutionId(draftInstitutionId);
    setAppliedYearId(draftYearId);
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={`${SCHOOL_HEALTH_LABEL} Dashboard`}
        description="Overview of institutions, students, health camps, OP cases, and pharmacy stock."
      />

      {/* Filters */}
      <SectionCard className="p-4 sm:p-5">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-[1fr_1fr_auto] md:items-end">
          <Select
            label="Institution"
            selectedKey={draftInstitutionId ?? "all"}
            onSelectionChange={(key) => {
              const next = key && String(key) !== "all" ? String(key) : undefined;
              setDraftInstitutionId(next);
              setDraftYearId(undefined);
            }}
          >
            <SelectItem id="all">All Schools</SelectItem>
            {schools.map((school) => (
              <SelectItem key={school.id} id={school.id}>
                {school.name}
              </SelectItem>
            ))}
          </Select>
          <Select
            label="Academic Year"
            selectedKey={draftYearId ?? "all"}
            onSelectionChange={(key) =>
              setDraftYearId(key && String(key) !== "all" ? String(key) : undefined)
            }
          >
            <SelectItem id="all">All Years</SelectItem>
            {academicYears.map((year) => (
              <SelectItem key={year.id} id={year.id}>
                {year.name}
              </SelectItem>
            ))}
          </Select>
          <Button
            variant="primary"
            leadingIcon={RiFilter3Line}
            onClick={applyFilters}
            className="w-full md:w-40"
          >
            Apply
          </Button>
        </div>
      </SectionCard>

      {/* KPIs */}
      {dashboardError ? (
        <ErrorState
          title="Could not load dashboard"
          message="The dashboard request failed. Try again."
          retry={<Button variant="secondary" size="small" onClick={() => void refetchDashboard()}>Try again</Button>}
        />
      ) : (
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <KpiCard label="Total Institutions" value={dashboard?.total_institutions ?? 0} icon={RiBuilding2Line} />
        <KpiCard label="Total Students" value={dashboard?.total_students ?? 0} icon={RiGraduationCapLine} />
        <KpiCard
          label="Students Assessed"
          value={dashboard?.students_screened ?? 0}
          sub={assessedPercent}
          icon={RiFileCheckLine}
          tone="success"
        />
        <KpiCard label="Active Health Camps" value={dashboard?.upcoming_health_camps ?? 0} icon={RiCalendarCheckLine} />
        <KpiCard label="Today's OP Visits" value={todayOps} icon={RiUserHeartLine} />
        <KpiCard label="This Month OP Visits" value={monthOps} icon={RiCalendarLine} />
        <KpiCard label="Open OP Cases" value={dashboard?.open_op_cases ?? 0} icon={RiHeartPulseLine} />
        <KpiCard label="Completed Assessments" value={dashboard?.completed_assessments ?? 0} icon={RiClipboardLine} />
        <KpiCard
          label="Low Stock Medicines"
          value={dashboard?.low_stock_medicines ?? 0}
          icon={RiAlertLine}
          tone="danger"
        />
        <KpiCard
          label="Expiring Medicines"
          value={dashboard?.expiring_batches ?? 0}
          icon={RiHourglassLine}
          tone="danger"
        />
      </div>
      )}

      {/* Charts */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        {trendError ? (
          <ErrorState
            title="Could not load OP visits trend"
            message="The health room report request failed. Try again."
            retry={<Button variant="secondary" size="small" onClick={() => void refetchTrend()}>Try again</Button>}
          />
        ) : (
        <LineChart
          className="xl:col-span-2"
          title="OP Visits Trend (Last 30 Days)"
          description="Cases opened and closed per day."
          data={trendPoints}
          series={[
            { key: "opened", label: "Opened", color: "var(--color-accent-700)" },
            { key: "closed", label: "Closed" },
          ]}
          showArea
          height={280}
          loading={trendLoading}
        />
        )}
        {institutionError ? (
          <ErrorState
            title="Could not load institution visits"
            message="The institution report request failed. Try again."
            retry={<Button variant="secondary" size="small" onClick={() => void refetchInstitutions()}>Try again</Button>}
          />
        ) : (
        <BarList
          title="Institution-wise OP Visits"
          description="Total OP cases per institution."
          data={institutionBars}
          formatValue={(value) => String(value)}
          loading={institutionLoading}
        />
        )}
      </div>

      {/* Sentinel: the sections below load their data when this scrolls near. */}
      <div ref={belowFold.ref} aria-hidden className="h-0" />

      {/* Recent OP cases + low stock */}
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
        <SectionCard title="Recent OP Cases" className="p-5">
          {opError ? (
            <ErrorState
              title="Could not load OP cases"
              message="The OP cases request failed. Try again."
              retry={<Button variant="secondary" size="small" onClick={() => void refetchOpCases()}>Try again</Button>}
            />
          ) : recentOpCases.length > 0 ? (
            <DataTable flush
              aria-label="Recent OP Cases"
              columns={[
                {
                  id: "case_number", isRowHeader: true,
                  className: "w-[17%]",
                  header: "Case #",
                  cell: (row: any) => (
                    <span className="rounded-md border border-border-button-default px-1.5 py-0.5 text-caption-1-medium text-text-secondary">
                      {row.case_number}
                    </span>
                  ),
                },
                {
                  id: "patient",
                  className: "w-[21%]",
                  header: "Patient",
                  cell: (row: any) => {
                    const student = studentById.get(row.student_id_ref);
                    const label = student
                      ? `${student.first_name} ${student.last_name}`.trim()
                      : "Unknown student";
                    return (
                      <span className="block max-w-[150px] truncate" title={label}>
                        {label}
                      </span>
                    );
                  },
                },
                { id: "type", className: "w-[10%]", header: "Type", cell: () => "Student" },
                {
                  id: "school",
                  className: "w-[34%]",
                  header: "School",
                  cell: (row: any) => {
                    const label = row.institution_id
                      ? (schoolNameById.get(row.institution_id) ?? "—")
                      : "—";
                    return (
                      <span className="block max-w-[190px] truncate" title={label}>
                        {label}
                      </span>
                    );
                  },
                },
                { id: "date", className: "w-[18%]", header: "Date", cell: (row: any) => formatDate(row.visit_date) },
              ]}
              rows={recentOpCases}
              rowId={(row: any) => row.id}
              empty={<EmptyState title="No OP cases" body="OP visits will appear here." />}
            />
          ) : (
            <EmptyState title="No OP cases" body="OP visits will appear here." />
          )}
        </SectionCard>

        <SectionCard title="Low Stock & Expiring Medicines" className="p-5">
          {medicineError ? (
            <ErrorState
              title="Could not load medicines"
              message="The medicines report request failed. Try again."
              retry={<Button variant="secondary" size="small" onClick={() => void refetchMedicines()}>Try again</Button>}
            />
          ) : flaggedMedicines.length > 0 ? (
            <ul className="flex flex-col divide-y divide-separator-border">
              {flaggedMedicines.slice(0, 8).map((medicine) => (
                <li
                  key={medicine.medicine_name}
                  className="flex items-center justify-between gap-3 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-body-2-medium text-text-primary">
                      {medicine.medicine_name}
                    </p>
                    <p className="text-caption-1-regular text-text-tertiary">
                      Stock {medicine.total_stock} · Minimum {medicine.min_threshold}
                      {medicine.category ? ` · ${medicine.category}` : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    {medicine.is_low_stock && (
                      <span className="rounded-full bg-background-secondary-default px-2 py-0.5 text-caption-1-medium text-text-error-primary">
                        Low stock
                      </span>
                    )}
                    {medicine.expiring_soon && (
                      <span className="rounded-full bg-background-secondary-default px-2 py-0.5 text-caption-1-medium text-text-error-primary">
                        Expiring soon
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="flex flex-col items-center gap-2 py-10 text-center">
              <RiCapsuleLine className="size-10 text-text-tertiary" aria-hidden />
              <p className="text-body-regular text-text-secondary">
                {medicineLoading
                  ? "Checking medicine stock…"
                  : "Stock levels look healthy — nothing to flag."}
              </p>
            </div>
          )}
        </SectionCard>
      </div>

      {/* Complaints + frequent visitors */}
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
        <BarList
          title="Most Common Complaints"
          description="OP cases by complaint, most frequent first."
          data={complaintCounts.slice(0, 6)}
          formatValue={(value) => String(value)}
          loading={opLoading}
        />
        <SectionCard title="Frequent OP Visitors" className="p-5">
          {frequentVisitors.length > 0 ? (
            <DataTable flush
              aria-label="Frequent OP Visitors"
              columns={[
                {
                  id: "student", isRowHeader: true,
                  className: "w-[28%]",
                  header: "Student",
                  cell: (row: any) => {
                    const student = studentById.get(row.studentId);
                    const label = student
                      ? `${student.first_name} ${student.last_name}`.trim()
                      : "Unknown student";
                    return (
                      <span className="block max-w-[160px] truncate" title={label}>
                        {label}
                      </span>
                    );
                  },
                },
                {
                  id: "school",
                  className: "w-[36%]",
                  header: "School",
                  cell: (row: any) => {
                    const student = studentById.get(row.studentId);
                    const label = student?.institution_id
                      ? (schoolNameById.get(student.institution_id) ?? "—")
                      : "—";
                    return (
                      <span className="block max-w-[200px] truncate" title={label}>
                        {label}
                      </span>
                    );
                  },
                },
                {
                  id: "class",
                  className: "w-[24%]",
                  header: "Class / Group",
                  cell: (row: any) => {
                    const student = studentById.get(row.studentId);
                    const label = student?.class_id
                      ? (classNameById.get(student.class_id) ?? "—")
                      : "—";
                    return (
                      <span className="block max-w-[140px] truncate" title={label}>
                        {label}
                      </span>
                    );
                  },
                },
                {
                  id: "visits",
                  className: "w-[12%]",
                  header: "Visits",
                  cell: (row: any) => (
                    <span className="rounded-md border border-border-button-default px-1.5 py-0.5 text-caption-1-medium text-text-secondary">
                      {row.visits}
                    </span>
                  ),
                },
              ]}
              rows={frequentVisitors}
              rowId={(row: any) => row.studentId}
              empty={<EmptyState title="No OP visitors yet" />}
            />
          ) : (
            <EmptyState title="No OP visitors yet" />
          )}
        </SectionCard>
      </div>

      {/* Distribution + camp completion */}
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
        <SectionCard title="Complaint Distribution" className="p-5">
          <ComplaintDonut data={complaintCounts} />
        </SectionCard>
        <SectionCard title="Health Camp Completion" className="p-5">
          {campReportError ? (
            <ErrorState
              title="Could not load health camp completion"
              message="The health camps report request failed. Try again."
              retry={<Button variant="secondary" size="small" onClick={() => void refetchCampReport()}>Try again</Button>}
            />
          ) : campCompletion.length > 0 ? (
            <DataTable flush
              aria-label="Health Camp Completion"
              columns={[
                { id: "camp", isRowHeader: true, header: "Camp", cell: (row: any) => row.camp_name },
                {
                  id: "school",
                  header: "School",
                  cell: (row: any) => {
                    const institutionId = campById.get(row.camp_id)?.institution_id;
                    return institutionId
                      ? (schoolNameById.get(institutionId) ?? "—")
                      : "—";
                  },
                },
                { id: "assessed", header: "Assessed", cell: (row: any) => row.screened },
                { id: "total", header: "Total", cell: (row: any) => row.total_participants },
                {
                  id: "completion",
                  header: "Completion",
                  cell: (row: any) => {
                    const pct =
                      Number(row.total_participants) > 0
                        ? Math.round((Number(row.screened) / Number(row.total_participants)) * 1000) / 10
                        : 0;
                    return (
                      <span className="flex items-center gap-2">
                        <span className="h-2 w-24 overflow-hidden rounded-full bg-chart-track">
                          <span
                            className="block h-full rounded-full bg-accent-600"
                            style={{ width: `${Math.min(pct, 100)}%` }}
                          />
                        </span>
                        <span className="text-caption-1-regular text-text-secondary tabular-nums">
                          {pct}%
                        </span>
                      </span>
                    );
                  },
                },
              ]}
              rows={campCompletion}
              rowId={(row: any) => row.camp_id}
              empty={<EmptyState title="No health camps" />}
            />
          ) : (
            <EmptyState
              title="No health camps"
              body={campReportLoading ? "Loading camps…" : "Camp completion will appear here."}
            />
          )}
        </SectionCard>
      </div>
    </div>
  );
}
