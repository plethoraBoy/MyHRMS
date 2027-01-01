"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  RiCapsuleLine,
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
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { ProgressTrack } from "@workspace/ui/components/base/progress/progress";
import { LineChart } from "@workspace/ui/components/application/charts/charts/revenue-charts";
import { BarList } from "@workspace/ui/components/application/charts/charts/traffic-charts";
import { chartColor } from "@workspace/ui/components/application/charts/chart-utils";
import { formatDate } from "@workspace/shared/format";
import type { OPCase } from "@workspace/shared/types";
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

interface FrequentVisitorRow {
  studentId: string;
  visits: number;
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

function MetricCard({
  label,
  value,
  sub,
  tone = "default",
}: {
  label: string;
  value: number | string;
  sub?: string;
  tone?: "default" | "success" | "danger";
}) {
  return (
    <SectionCard bodyClassName="p-4 sm:p-5">
      <p className="text-caption-1-medium text-text-secondary">{label}</p>
      <p
        className={cx(
          "mt-1 text-title-1-semibold tabular-nums text-text-primary",
          tone === "danger" && "text-text-error-primary",
          tone === "success" && "text-state-success-text",
        )}
      >
        {value}
      </p>
      {sub ? <p className="mt-0.5 text-caption-1-regular text-text-tertiary">{sub}</p> : null}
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
      <p className="py-10 text-center text-body-2-regular text-text-tertiary">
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

  // Filters apply instantly. Reports that accept institution_id refetch with
  // it; OP-derived lists filter locally.
  const [institutionId, setInstitutionId] = useState<string | undefined>(undefined);
  const [yearId, setYearId] = useState<string | undefined>(undefined);

  // Aggregates (complaints, frequent visitors, recent) use a bounded
  // 200-case server fetch; today/month KPIs come from the trend report.
  const { data: opCasesData, isLoading: opLoading, isError: opError, refetch: refetchOpCases } = useOPCases(
    {
      per_page: 200,
      institution_id: institutionId,
    },
    belowFold.inView && can(PERMISSIONS.schoolOPCasesView),
  );

  const { data: yearsData } = useQuery({
    queryKey: ["academic-years", institutionId],
    queryFn: () =>
      api.academicYears({ institution_id: institutionId as string, per_page: 100 }),
    enabled: Boolean(institutionId),
  });
  const academicYears = yearsData?.data ?? [];

  const { data: classesData } = useQuery({
    queryKey: ["classes", institutionId],
    queryFn: () =>
      api.classes({ institution_id: institutionId as string, per_page: 100 }),
    enabled: Boolean(institutionId),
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
      { institution_id: institutionId },
      can(PERMISSIONS.schoolReportsView),
    );
  const { data: campReportData, isLoading: campReportLoading, isError: campReportError, refetch: refetchCampReport } = useReportHealthCamps(
    { institution_id: institutionId },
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

  const recentOpCases = [...allOpCases]
    .sort((a, b) => b.visit_date.localeCompare(a.visit_date))
    .slice(0, 8);

  const flaggedMedicines = (
    (medicineData?.data ?? []) as unknown as MedicineFlagRow[]
  ).filter((row) => row.is_low_stock || row.expiring_soon);

  const complaintCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const opCase of allOpCases) {
      const label = opCase.complaint_id
        ? (complaintNameById.get(opCase.complaint_id) ?? opCase.symptoms ?? "Unspecified")
        : (opCase.symptoms ?? "Unspecified");
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value);
  }, [allOpCases, complaintNameById]);

  const frequentVisitors = useMemo(() => {
    const counts = new Map<string, number>();
    for (const opCase of allOpCases) {
      counts.set(opCase.student_id_ref, (counts.get(opCase.student_id_ref) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([studentId, visits]) => ({ studentId, visits }))
      .sort((a, b) => b.visits - a.visits)
      .slice(0, 8);
  }, [allOpCases]);

  const campCompletion = (
    (campReportData?.data ?? []) as unknown as CampCompletionRow[]
  ).filter((row) => {
    if (!yearId) return true;
    return campById.get(row.camp_id)?.academic_year_id === yearId;
  });

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={`${SCHOOL_HEALTH_LABEL} dashboard`}
        description="Institutions, students, health camps, OP cases and pharmacy stock at a glance."
      />

      {/* Filters */}
      <SectionCard bodyClassName="p-4 sm:p-5">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Select
            label="Institution"
            selectedKey={institutionId ?? "all"}
            onSelectionChange={(key) => {
              const next = key && String(key) !== "all" ? String(key) : undefined;
              setInstitutionId(next);
              setYearId(undefined);
            }}
          >
            <SelectItem id="all">All institutions</SelectItem>
            {schools.map((school) => (
              <SelectItem key={school.id} id={school.id}>
                {school.name}
              </SelectItem>
            ))}
          </Select>
          <Select
            label="Academic year"
            selectedKey={yearId ?? "all"}
            onSelectionChange={(key) => setYearId(key && String(key) !== "all" ? String(key) : undefined)}
            isDisabled={!institutionId}
          >
            <SelectItem id="all">All years</SelectItem>
            {academicYears.map((year) => (
              <SelectItem key={year.id} id={year.id}>
                {year.name}
              </SelectItem>
            ))}
          </Select>
        </div>
      </SectionCard>

      {/* KPIs */}
      {dashboardError ? (
        <SectionCard bodyClassName="p-5">
          <ErrorState
            title="Could not load dashboard"
            message="The dashboard request failed. Check your connection and try again."
            retry={<Button variant="secondary" size="small" onClick={() => void refetchDashboard()}>Try again</Button>}
          />
        </SectionCard>
      ) : (
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <MetricCard label="Total institutions" value={dashboard?.total_institutions ?? 0} />
          <MetricCard label="Total students" value={dashboard?.total_students ?? 0} />
          <MetricCard
            label="Students assessed"
            value={dashboard?.students_screened ?? 0}
            sub={assessedPercent ? `${assessedPercent} of all students` : "No students yet"}
            tone="success"
          />
          <MetricCard label="Active health camps" value={dashboard?.upcoming_health_camps ?? 0} />
          <MetricCard label="Today's OP visits" value={todayOps} />
          <MetricCard label="This month's OP visits" value={monthOps} />
          <MetricCard label="Open OP cases" value={dashboard?.open_op_cases ?? 0} />
          <MetricCard label="Completed assessments" value={dashboard?.completed_assessments ?? 0} />
          <MetricCard
            label="Low stock medicines"
            value={dashboard?.low_stock_medicines ?? 0}
            sub="Needs restocking"
            tone="danger"
          />
          <MetricCard
            label="Expiring medicines"
            value={dashboard?.expiring_batches ?? 0}
            sub="Batches nearing expiry"
            tone="danger"
          />
        </div>
      )}

      {/* Charts */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        {trendError ? (
          <SectionCard className="xl:col-span-2" bodyClassName="p-5">
            <ErrorState
              title="Could not load OP visits trend"
              message="The health room report request failed. Check your connection and try again."
              retry={<Button variant="secondary" size="small" onClick={() => void refetchTrend()}>Try again</Button>}
            />
          </SectionCard>
        ) : (
          <LineChart
            className="xl:col-span-2"
            title="OP visits trend"
            description="Cases opened and closed per day over the last 30 days."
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
          <SectionCard bodyClassName="p-5">
            <ErrorState
              title="Could not load institution visits"
              message="The institution report request failed. Check your connection and try again."
              retry={<Button variant="secondary" size="small" onClick={() => void refetchInstitutions()}>Try again</Button>}
            />
          </SectionCard>
        ) : (
          <BarList
            title="OP visits by institution"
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
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <SectionCard title="Recent OP cases" bodyClassName="p-5">
          {opError ? (
            <ErrorState
              title="Could not load OP cases"
              message="The OP cases request failed. Check your connection and try again."
              retry={<Button variant="secondary" size="small" onClick={() => void refetchOpCases()}>Try again</Button>}
            />
          ) : recentOpCases.length > 0 ? (
            <DataTable
              flush
              aria-label="Recent OP cases"
              isLoading={opLoading}
              columns={[
                {
                  id: "case_number",
                  isRowHeader: true,
                  header: "Case",
                  cell: (row) => (
                    <span className="whitespace-nowrap rounded-md border border-border-button-default px-1.5 py-0.5 text-caption-1-medium text-text-secondary">
                      {row.case_number}
                    </span>
                  ),
                },
                {
                  id: "patient",
                  header: "Patient",
                  cell: (row) => {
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
                {
                  id: "school",
                  header: "School",
                  cell: (row) => {
                    const label = row.institution_id
                      ? (schoolNameById.get(row.institution_id) ?? "–")
                      : "–";
                    return (
                      <span className="block max-w-[190px] truncate" title={label}>
                        {label}
                      </span>
                    );
                  },
                },
                { id: "date", header: "Date", cell: (row) => formatDate(row.visit_date) },
              ]}
              rows={recentOpCases}
              rowId={(row) => row.id}
              empty={<EmptyState title="No OP cases" body="OP visits will appear here." />}
            />
          ) : (
            <EmptyState title="No OP cases" body="OP visits will appear here once the health room logs them." />
          )}
        </SectionCard>

        <SectionCard title="Low stock and expiring medicines" bodyClassName="p-5">
          {medicineError ? (
            <ErrorState
              title="Could not load medicines"
              message="The medicines report request failed. Check your connection and try again."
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
                    {medicine.is_low_stock && <StatusBadge tone="danger">Low stock</StatusBadge>}
                    {medicine.expiring_soon && <StatusBadge tone="warning">Expiring soon</StatusBadge>}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="flex flex-col items-center gap-2 py-10 text-center">
              <RiCapsuleLine className="size-10 text-text-tertiary" aria-hidden />
              <p className="text-body-2-regular text-text-secondary">
                {medicineLoading
                  ? "Checking medicine stock…"
                  : "Stock levels look healthy. Nothing to flag."}
              </p>
            </div>
          )}
        </SectionCard>
      </div>

      {/* Complaints + frequent visitors */}
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <BarList
          title="Most common complaints"
          description="OP cases by complaint, most frequent first."
          data={complaintCounts.slice(0, 6)}
          formatValue={(value) => String(value)}
          loading={opLoading}
        />
        <SectionCard title="Frequent OP visitors" bodyClassName="p-5">
          {frequentVisitors.length > 0 ? (
            <DataTable
              flush
              aria-label="Frequent OP visitors"
              isLoading={opLoading}
              columns={[
                {
                  id: "student",
                  isRowHeader: true,
                  header: "Student",
                  cell: (row) => {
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
                  header: "School",
                  cell: (row) => {
                    const student = studentById.get(row.studentId);
                    const label = student?.institution_id
                      ? (schoolNameById.get(student.institution_id) ?? "–")
                      : "–";
                    return (
                      <span className="block max-w-[200px] truncate" title={label}>
                        {label}
                      </span>
                    );
                  },
                },
                {
                  id: "class",
                  header: "Class",
                  cell: (row) => {
                    const student = studentById.get(row.studentId);
                    const label = student?.class_id
                      ? (classNameById.get(student.class_id) ?? "–")
                      : "–";
                    return (
                      <span className="block max-w-[140px] truncate" title={label}>
                        {label}
                      </span>
                    );
                  },
                },
                {
                  id: "visits",
                  header: "Visits",
                  cell: (row) => (
                    <span className="tabular-nums text-text-secondary">{row.visits}</span>
                  ),
                },
              ]}
              rows={frequentVisitors}
              rowId={(row) => row.studentId}
              empty={<EmptyState title="No OP visitors yet" />}
            />
          ) : (
            <EmptyState title="No OP visitors yet" body="Frequent visitors are counted from OP cases." />
          )}
        </SectionCard>
      </div>

      {/* Distribution + camp completion */}
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <SectionCard title="Complaint distribution" bodyClassName="p-5">
          <ComplaintDonut data={complaintCounts} />
        </SectionCard>
        <SectionCard title="Health camp completion" bodyClassName="p-5">
          {campReportError ? (
            <ErrorState
              title="Could not load health camp completion"
              message="The health camps report request failed. Check your connection and try again."
              retry={<Button variant="secondary" size="small" onClick={() => void refetchCampReport()}>Try again</Button>}
            />
          ) : campCompletion.length > 0 ? (
            <DataTable
              flush
              aria-label="Health camp completion"
              isLoading={campReportLoading}
              columns={[
                { id: "camp", isRowHeader: true, header: "Camp", cell: (row) => row.camp_name },
                {
                  id: "school",
                  header: "School",
                  cell: (row) => {
                    const institutionId = campById.get(row.camp_id)?.institution_id;
                    return institutionId
                      ? (schoolNameById.get(institutionId) ?? "–")
                      : "–";
                  },
                },
                { id: "assessed", header: "Assessed", cell: (row) => row.screened },
                { id: "total", header: "Total", cell: (row) => row.total_participants },
                {
                  id: "completion",
                  header: "Completion",
                  cell: (row) => {
                    const pct =
                      Number(row.total_participants) > 0
                        ? Math.round((Number(row.screened) / Number(row.total_participants)) * 1000) / 10
                        : 0;
                    return (
                      <span className="flex items-center gap-2">
                        <ProgressTrack percentage={pct} size="sm" className="w-24" />
                        <span className="text-caption-1-regular text-text-secondary tabular-nums">
                          {pct}%
                        </span>
                      </span>
                    );
                  },
                },
              ]}
              rows={campCompletion}
              rowId={(row) => row.camp_id}
              empty={<EmptyState title="No health camps" />}
            />
          ) : (
            <EmptyState
              title="No health camps"
              body={campReportLoading ? "Loading camps…" : "Camp completion will appear here once camps have participants."}
            />
          )}
        </SectionCard>
      </div>
    </div>
  );
}
