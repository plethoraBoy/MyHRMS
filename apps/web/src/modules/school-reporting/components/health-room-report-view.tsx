"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import {
  RiBarChartLine,
  RiFileExcel2Line,
  RiFilePdf2Line,
  RiFilter3Line,
  RiHeartPulseLine,
  RiListOrdered,
  RiSchoolLine,
  RiTeamLine,
} from "@/lib/icons";

import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { LineChart } from "@workspace/ui/components/application/charts/charts/revenue-charts";
import { chartColor } from "@workspace/ui/components/application/charts/chart-utils";
import {
  useComplaints,
  useOPCases,
  useReportHealthRoom,
  useReportInstitutionTypes,
  useSchools,
  useStudents,
} from "@workspace/api-client/hooks";
import { useSchoolOptions } from "@/lib/use-school-options";
import { api } from "@workspace/api-client/client";

interface HealthRoomRow {
  date: string;
  op_cases_opened: number;
  op_cases_closed: number;
}

interface InstitutionVisitRow {
  institution_id: string;
  institution_name: string;
  total_op_cases: number;
}

function toISODate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function csvEscape(value: unknown): string {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function Donut({
  data,
  centerLabel,
  primaryColor,
}: {
  data: { label: string; value: number }[];
  centerLabel: string;
  primaryColor?: string;
}) {
  const total = data.reduce((sum, item) => sum + item.value, 0);
  if (total === 0) {
    return (
      <p className="py-16 text-center text-body-regular text-text-tertiary">
        No data for the selected period.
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
      color: index === 0 && primaryColor ? primaryColor : chartColor(index),
      dash: `${Math.max(length - 2, 0)} ${circumference - Math.max(length - 2, 0)}`,
      shift: -offset,
    };
    offset += length;
    return segment;
  });
  return (
    <div className="flex flex-col items-center gap-5">
      <svg viewBox="0 0 180 180" className="size-56" role="img" aria-label={`${centerLabel} chart`}>
        <g transform="rotate(-90 90 90)">
          {segments.map((segment) => (
            <circle
              key={segment.label}
              cx="90"
              cy="90"
              r={radius}
              fill="none"
              strokeWidth="30"
              stroke={segment.color}
              strokeDasharray={segment.dash}
              strokeDashoffset={segment.shift}
            />
          ))}
        </g>
        <text x="90" y="86" textAnchor="middle" className="fill-text-primary text-title-2-semibold">
          {total.toLocaleString()}
        </text>
        <text x="90" y="104" textAnchor="middle" className="fill-text-tertiary text-caption-1-regular">
          {centerLabel}
        </text>
      </svg>
      <ul className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5">
        {segments.map((segment) => (
          <li key={segment.label} className="flex items-center gap-1.5 text-caption-1-regular text-text-secondary">
            <span aria-hidden className="size-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: segment.color }} />
            {segment.label} · {segment.value.toLocaleString()}
          </li>
        ))}
      </ul>
    </div>
  );
}

function VerticalBars({ data }: { data: { label: string; value: number }[] }) {
  const max = Math.max(...data.map((item) => item.value), 1);
  if (data.length === 0) {
    return (
      <p className="py-16 text-center text-body-regular text-text-tertiary">No data for the selected period.</p>
    );
  }
  return (
    <div className="flex h-64 items-end gap-4 px-2">
      {data.map((item) => (
        <div key={item.label} className="flex min-w-0 flex-1 flex-col items-center gap-2">
          <span className="text-caption-1-medium text-text-secondary tabular-nums">
            {item.value.toLocaleString()}
          </span>
          <div
            className="w-full max-w-16 rounded-t-lg bg-accent-600 transition-[height] duration-500 ease-out motion-reduce:transition-none"
            style={{ height: `${item.value > 0 ? Math.max((item.value / max) * 170, 6) : 2}px` }}
          />
          <span
            className="w-full truncate text-center text-caption-1-regular text-text-tertiary"
            title={item.label}
          >
            {item.label}
          </span>
        </div>
      ))}
    </div>
  );
}

export function HealthRoomReportView() {
  const { data: schoolsData } = useSchoolOptions();
  const schools = schoolsData?.data ?? [];
  const { data: studentsData } = useStudents({ per_page: 100 });
  const { data: complaintsData } = useComplaints({ per_page: 200 });

  const [draftInstitutionId, setDraftInstitutionId] = useState<string | undefined>(undefined);
  const [draftYearId, setDraftYearId] = useState<string | undefined>(undefined);
  const [draftPatientType, setDraftPatientType] = useState("all");
  const [draftFrom, setDraftFrom] = useState("");
  const [draftTo, setDraftTo] = useState("");
  const [appliedInstitutionId, setAppliedInstitutionId] = useState<string | undefined>(undefined);
  const [appliedFrom, setAppliedFrom] = useState("");
  const [appliedTo, setAppliedTo] = useState("");

  const { data: opCasesData, isError: opCasesError, refetch: refetchOpCases } = useOPCases({
    per_page: 200,
    institution_id: appliedInstitutionId,
    from: appliedFrom || undefined,
    to: appliedTo || undefined,
  });

  const today = toISODate(new Date());
  const thirtyDaysAgo = toISODate(new Date(Date.now() - 29 * 86_400_000));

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
  const { data: trendData, isLoading: trendLoading, isError: trendError, refetch: refetchTrend } = useReportHealthRoom({
    from: appliedFrom || thirtyDaysAgo,
    to: appliedTo || today,
  });
  const { data: institutionData } = useReportInstitutionTypes({
    institution_id: appliedInstitutionId,
  });

  const studentById = useMemo(
    () => new Map((studentsData?.data ?? []).map((student) => [student.id, student])),
    [studentsData],
  );
  const complaintNameById = useMemo(
    () => new Map((complaintsData?.data ?? []).map((c) => [c.id, c.name])),
    [complaintsData],
  );
  const classNameById = useMemo(
    () => new Map((appliedClassesData?.data ?? []).map((klass) => [klass.id, klass.name])),
    [appliedClassesData],
  );

  const filteredCases = opCasesData?.data ?? [];

  const complaintLabelOf = (opCase: any): string =>
    opCase.complaint_id
      ? (complaintNameById.get(opCase.complaint_id) ?? opCase.symptoms ?? "Unspecified")
      : (opCase.symptoms ?? "Unspecified");

  const complaintCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const opCase of filteredCases) {
      const label = complaintLabelOf(opCase);
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredCases, complaintNameById]);

  const frequentVisitors = useMemo(() => {
    const counts = new Map<string, number>();
    for (const opCase of filteredCases) {
      counts.set(opCase.student_id_ref, (counts.get(opCase.student_id_ref) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([studentId, visits]) => ({ studentId, visits }))
      .sort((a, b) => b.visits - a.visits)
      .slice(0, 10);
  }, [filteredCases]);

  const institutionRows = (institutionData?.data ?? []) as unknown as InstitutionVisitRow[];
  const reportTotalCases = institutionRows.reduce(
    (sum, row) => sum + Number(row.total_op_cases ?? 0),
    0,
  );
  const reportSchoolsWithActivity = institutionRows.filter(
    (row) => Number(row.total_op_cases ?? 0) > 0,
  ).length;

  const kpis = useMemo(() => {
    const schoolIds = new Set<string>();
    const complaintLabels = new Set<string>();
    const patientIds = new Set<string>();
    for (const opCase of filteredCases) {
      if (opCase.institution_id) schoolIds.add(opCase.institution_id);
      complaintLabels.add(complaintLabelOf(opCase));
      patientIds.add(opCase.student_id_ref);
    }
    return {
      totalCases:
        appliedFrom || appliedTo ? filteredCases.length : reportTotalCases,
      schoolsWithActivity:
        appliedFrom || appliedTo ? schoolIds.size : reportSchoolsWithActivity,
      uniqueComplaints: complaintLabels.size,
      frequentVisitorsCount: patientIds.size,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredCases, complaintNameById, appliedFrom, appliedTo, reportTotalCases, reportSchoolsWithActivity]);

  const trendPoints = ((trendData?.data ?? []) as unknown as HealthRoomRow[]).map((row) => ({
    label: new Date(`${row.date.slice(0, 10)}T00:00:00`).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    }),
    opened: Number(row.op_cases_opened ?? 0),
    closed: Number(row.op_cases_closed ?? 0),
  }));

  const schoolBars = (
    (institutionData?.data ?? []) as unknown as InstitutionVisitRow[]
  )
    .map((row) => ({ label: row.institution_name, value: Number(row.total_op_cases ?? 0) }))
    .sort((a, b) => b.value - a.value);

  const exportCsv = () => {
    const lines = [
      "case_number,date,institution,patient,complaint,treatment,status",
      ...filteredCases.map((opCase) => {
        const student = studentById.get(opCase.student_id_ref);
        const school = schools.find((s) => s.id === opCase.institution_id);
        return [
          csvEscape(opCase.case_number),
          csvEscape(opCase.visit_date),
          csvEscape(school?.name ?? ""),
          csvEscape(student ? `${student.first_name} ${student.last_name}` : ""),
          csvEscape(complaintLabelOf(opCase)),
          csvEscape(opCase.treatment ?? ""),
          csvEscape(opCase.status),
        ].join(",");
      }),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "health-room-report.csv";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const applyFilters = () => {
    setAppliedInstitutionId(draftInstitutionId);
    setAppliedFrom(draftFrom);
    setAppliedTo(draftTo);
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="flex items-center gap-2 text-title-2-semibold text-text-primary">
          <RiBarChartLine className="size-6 text-accent-600" aria-hidden />
          Health Room Reports
        </h1>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="small" leadingIcon={RiFileExcel2Line} onClick={exportCsv}>
            Export CSV
          </Button>
          <Button
            variant="secondary"
            size="small"
            leadingIcon={RiFilePdf2Line}
            className="text-text-error-primary"
            onClick={() => window.print()}
          >
            PDF
          </Button>
        </div>
      </div>

      {/* Filters */}
      <SectionCard className="p-4 sm:p-5">
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-[1fr_1fr_1fr_1fr_1fr_auto]">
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
              <SelectItem id="all">All</SelectItem>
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
          <div className="flex items-end">
            <Button variant="primary" size="small" leadingIcon={RiFilter3Line} onClick={applyFilters}>
              Apply
            </Button>
          </div>
        </div>
      </SectionCard>

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        {[
          { label: "Total OP Cases", value: kpis.totalCases.toLocaleString(), icon: RiHeartPulseLine },
          { label: "Schools with Activity", value: kpis.schoolsWithActivity, icon: RiSchoolLine },
          { label: "Unique Complaints", value: kpis.uniqueComplaints, icon: RiListOrdered },
          { label: "Frequent Visitors", value: kpis.frequentVisitorsCount, icon: RiTeamLine },
        ].map((kpi) => {
          const Icon = kpi.icon;
          return (
            <SectionCard key={kpi.label} className="p-4 sm:p-5">
              <div className="flex items-center gap-4">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-accent-100">
                  <Icon className="size-5 text-accent-600" aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className="text-title-2-semibold text-text-primary tabular-nums">{kpi.value}</p>
                  <p className="text-caption-1-regular text-text-tertiary">{kpi.label}</p>
                </div>
              </div>
            </SectionCard>
          );
        })}
      </div>

      {/* Trend + complaint distribution */}
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-3">
        {trendError ? (
          <SectionCard className="p-5 xl:col-span-2">
            <ErrorState
              title="Could not load OP visit trend"
              message="The health room report request failed. Try again."
              retry={<Button variant="secondary" size="small" onClick={() => void refetchTrend()}>Try again</Button>}
            />
          </SectionCard>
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
            height={320}
            loading={trendLoading}
          />
        )}
        <SectionCard title="Complaint Distribution" className="p-5">
          <Donut data={complaintCounts} centerLabel="complaints" />
        </SectionCard>
      </div>

      {/* Frequent visitors + most common complaints */}
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
        <SectionCard title="Frequent OP Visitors (Top 10)" className="p-5">
          <DataTable flush
            aria-label="Frequent OP Visitors"
            columns={[
              {
                id: "patient",
                header: "Patient",
                cell: (row: any) => {
                  const student = studentById.get(row.studentId);
                  const label = student
                    ? `${student.first_name} ${student.last_name}`.trim()
                    : "Unknown student";
                  return (
                    <span className="block max-w-[180px] truncate" title={label}>
                      {label}
                    </span>
                  );
                },
              },
              {
                id: "class_group",
                header: "Class / Group",
                cell: (row: any) => {
                  const student = studentById.get(row.studentId);
                  return student?.class_id ? (
                    (classNameById.get(student.class_id) ?? <span className="text-text-tertiary">-</span>)
                  ) : (
                    <span className="text-text-tertiary">-</span>
                  );
                },
              },
              {
                id: "visits",
                header: "Visits",
                cell: (row: any) => (
                  <span className="inline-flex rounded-md bg-accent-100 px-1.5 py-0.5 text-caption-1-medium text-accent-900 tabular-nums">
                    {row.visits}
                  </span>
                ),
              },
            ]}
            rows={frequentVisitors}
            rowId={(row: any) => row.studentId}
            error={opCasesError ? (
              <ErrorState
                title="Could not load OP visitors"
                message="The OP cases request failed. Try again."
                retry={<Button variant="secondary" size="small" onClick={() => void refetchOpCases()}>Try again</Button>}
              />
            ) : undefined}
            empty={<EmptyState title="No OP visitors yet" />}
          />
        </SectionCard>

        <SectionCard title="Most Common Complaints" className="p-5">
          <DataTable flush
            aria-label="Most Common Complaints"
            columns={[
              { id: "complaint", isRowHeader: true, header: "Complaint", cell: (row: any) => row.label },
              {
                id: "count",
                header: "Count",
                cell: (row: any) => (
                  <span className="inline-flex rounded-md bg-accent-800 px-1.5 py-0.5 text-caption-1-medium text-text-white tabular-nums">
                    {row.value}
                  </span>
                ),
              },
            ]}
            rows={complaintCounts}
            rowId={(row: any) => row.label}
            empty={<EmptyState title="No complaints recorded yet" />}
          />
        </SectionCard>
      </div>

      {/* School-wise + patient type */}
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
        <SectionCard title="School-wise OP Visits" className="p-5">
          <VerticalBars data={schoolBars} />
        </SectionCard>
        <SectionCard title="Patient Type Breakdown" className="p-5">
          <Donut
            data={[{ label: "Student", value: filteredCases.length }].filter((d) => d.value > 0)}
            centerLabel="patients"
            primaryColor="var(--color-accent-700)"
          />
        </SectionCard>
      </div>
    </div>
  );
}
