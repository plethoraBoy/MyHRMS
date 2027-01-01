"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import {
  RiFileExcel2Line,
  RiFilePdf2Line,
} from "@/lib/icons";

import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { DataTable } from "@workspace/ui/components/patterns/data-table";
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

const STATUS_LABEL: Record<string, string> = {
  open: "Open",
  in_treatment: "In treatment",
  referred: "Referred",
  closed: "Closed",
  cancelled: "Cancelled",
};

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
      <p className="py-16 text-center text-body-2-regular text-text-tertiary">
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
      <p className="py-16 text-center text-body-2-regular text-text-tertiary">
        No data for the selected period.
      </p>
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
            className="w-full max-w-16 rounded-t-lg bg-accent-600"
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

function KpiCard({ label, value }: { label: string; value: number | string }) {
  return (
    <SectionCard bodyClassName="p-4 sm:p-5">
      <p className="text-caption-1-medium text-text-secondary">{label}</p>
      <p className="mt-1 text-title-1-semibold tabular-nums text-text-primary">
        {typeof value === "number" ? value.toLocaleString() : value}
      </p>
    </SectionCard>
  );
}

export function HealthRoomReportView() {
  const { data: schoolsData } = useSchoolOptions();
  const schools = schoolsData?.data ?? [];
  const { data: studentsData } = useStudents({ per_page: 100 });
  const { data: complaintsData } = useComplaints({ per_page: 200 });

  const [institutionId, setInstitutionId] = useState<string | undefined>(undefined);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const { data: opCasesData, isLoading: opCasesLoading, isError: opCasesError, refetch: refetchOpCases } = useOPCases({
    per_page: 200,
    institution_id: institutionId,
    from: from || undefined,
    to: to || undefined,
  });

  const today = toISODate(new Date());
  const thirtyDaysAgo = toISODate(new Date(Date.now() - 29 * 86_400_000));

  const { data: classesData } = useQuery({
    queryKey: ["classes", institutionId],
    queryFn: () =>
      api.classes({ institution_id: institutionId as string, per_page: 100 }),
    enabled: Boolean(institutionId),
  });
  const { data: trendData, isLoading: trendLoading, isError: trendError, refetch: refetchTrend } = useReportHealthRoom({
    from: from || thirtyDaysAgo,
    to: to || today,
  });
  const { data: institutionData } = useReportInstitutionTypes({
    institution_id: institutionId,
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
    () => new Map((classesData?.data ?? []).map((klass) => [klass.id, klass.name])),
    [classesData],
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
     
  }, [filteredCases, complaintNameById]);

  const statusCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const opCase of filteredCases) {
      const label = STATUS_LABEL[opCase.status] ?? opCase.status;
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return [...counts.entries()].map(([label, value]) => ({ label, value }));
  }, [filteredCases]);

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
      totalCases: from || to ? filteredCases.length : reportTotalCases,
      schoolsWithActivity: from || to ? schoolIds.size : reportSchoolsWithActivity,
      uniqueComplaints: complaintLabels.size,
      frequentVisitorsCount: patientIds.size,
    };
     
  }, [filteredCases, complaintNameById, from, to, reportTotalCases, reportSchoolsWithActivity]);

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

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Health room report"
        description="OP visits, complaints and student activity by institution and date range."
        actions={
          <>
            <Button variant="secondary" size="small" leadingIcon={RiFileExcel2Line} onClick={exportCsv} disabled={filteredCases.length === 0}>
              Export CSV
            </Button>
            <Button variant="secondary" size="small" leadingIcon={RiFilePdf2Line} onClick={() => window.print()}>
              Print PDF
            </Button>
          </>
        }
      />

      {/* Filters */}
      <SectionCard bodyClassName="p-4 sm:p-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <Select
            label="Institution"
            selectedKey={institutionId ?? "all"}
            onSelectionChange={(key) =>
              setInstitutionId(key && String(key) !== "all" ? String(key) : undefined)
            }
          >
            <SelectItem id="all">All institutions</SelectItem>
            {schools.map((school) => (
              <SelectItem key={school.id} id={school.id}>{school.name}</SelectItem>
            ))}
          </Select>
          <Input label="Date from" value={from} onChange={(v: string) => setFrom(v)} type="date" />
          <Input label="Date to" value={to} onChange={(v: string) => setTo(v)} type="date" />
        </div>
      </SectionCard>

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <KpiCard label="Total OP cases" value={kpis.totalCases} />
        <KpiCard label="Schools with activity" value={kpis.schoolsWithActivity} />
        <KpiCard label="Unique complaints" value={kpis.uniqueComplaints} />
        <KpiCard label="Students seen" value={kpis.frequentVisitorsCount} />
      </div>

      {/* Trend + complaint distribution */}
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-3">
        {trendError ? (
          <SectionCard className="xl:col-span-2" bodyClassName="p-5">
            <ErrorState
              title="Could not load OP visit trend"
              message="The health room report request failed. Check your connection and try again."
              retry={<Button variant="secondary" size="small" onClick={() => void refetchTrend()}>Try again</Button>}
            />
          </SectionCard>
        ) : (
          <LineChart
            className="xl:col-span-2"
            title="OP visits over time"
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
        <SectionCard title="Complaint distribution" bodyClassName="p-5">
          <Donut data={complaintCounts} centerLabel="complaints" />
        </SectionCard>
      </div>

      {/* Frequent visitors + most common complaints */}
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <SectionCard title="Frequent OP visitors (top 10)" bodyClassName="p-5">
          <DataTable
            flush
            aria-label="Frequent OP visitors"
            isLoading={opCasesLoading}
            columns={[
              {
                id: "patient",
                // React Aria tables require exactly one row-header column.
                isRowHeader: true,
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
                header: "Class",
                cell: (row: any) => {
                  const student = studentById.get(row.studentId);
                  return student?.class_id ? (
                    (classNameById.get(student.class_id) ?? <span className="text-text-tertiary">–</span>)
                  ) : (
                    <span className="text-text-tertiary">–</span>
                  );
                },
              },
              {
                id: "visits",
                header: "Visits",
                cell: (row: any) => (
                  <span className="tabular-nums text-text-secondary">{row.visits}</span>
                ),
              },
            ]}
            rows={frequentVisitors}
            rowId={(row: any) => row.studentId}
            error={
              opCasesError ? (
                <ErrorState
                  title="Could not load OP visitors"
                  message="The OP cases request failed. Check your connection and try again."
                  retry={<Button variant="secondary" size="small" onClick={() => void refetchOpCases()}>Try again</Button>}
                />
              ) : undefined
            }
            empty={<EmptyState title="No OP visitors yet" body="Visits in this period will be counted here." />}
          />
        </SectionCard>

        <SectionCard title="Most common complaints" bodyClassName="p-5">
          <DataTable
            flush
            aria-label="Most common complaints"
            isLoading={opCasesLoading}
            columns={[
              { id: "complaint", isRowHeader: true, header: "Complaint", cell: (row: any) => row.label },
              {
                id: "count",
                header: "Cases",
                cell: (row: any) => (
                  <span className="tabular-nums text-text-secondary">{row.value}</span>
                ),
              },
            ]}
            rows={complaintCounts}
            rowId={(row: any) => row.label}
            empty={<EmptyState title="No complaints recorded yet" body="Complaints from OP cases in this period appear here." />}
          />
        </SectionCard>
      </div>

      {/* School-wise + case status */}
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <SectionCard title="OP visits by school" bodyClassName="p-5">
          <VerticalBars data={schoolBars} />
        </SectionCard>
        <SectionCard title="Cases by status" bodyClassName="p-5">
          <Donut data={statusCounts} centerLabel="cases" />
        </SectionCard>
      </div>
    </div>
  );
}
