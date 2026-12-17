"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";

import {
  RiBankLine,
  RiBuilding2Line,
  RiFileExcel2Line,
  RiFilter3Line,
  RiGraduationCapLine,
  RiHeartPulseLine,
  RiMedalLine,
  RiStethoscopeLine,
} from "@/lib/icons";

import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { BarList } from "@workspace/ui/components/application/charts/charts/traffic-charts";
import { chartColor } from "@workspace/ui/components/application/charts/chart-utils";
import { useReportInstitutionTypes } from "@workspace/api-client/hooks";
import { useSchoolOptions } from "@/lib/use-school-options";
import { api } from "@workspace/api-client/client";
import { cx } from "@workspace/ui/utils/cx";

interface InstitutionRow {
  institution_id: string;
  institution_name: string;
  institution_code: string;
  total_students: number;
  total_staff: number;
  total_camps: number;
  total_op_cases: number;
  active_academic_years: number;
}

type InstitutionKind = "school" | "college" | "academy";

const KIND_META: Record<
  InstitutionKind,
  { label: string; icon: typeof RiBuilding2Line; plural: string }
> = {
  school: { label: "Schools", icon: RiBuilding2Line, plural: "schools" },
  college: { label: "Colleges", icon: RiBankLine, plural: "colleges" },
  academy: { label: "Academies", icon: RiMedalLine, plural: "academies" },
};

function csvEscape(value: unknown): string {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function TypeDonut({ data }: { data: { label: string; value: number }[] }) {
  const total = data.reduce((sum, item) => sum + item.value, 0);
  if (total === 0) {
    return (
      <p className="py-16 text-center text-body-regular text-text-tertiary">
        No OP visits recorded yet.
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
      color: index === 0 ? "var(--color-accent-700)" : chartColor(index),
      dash: `${Math.max(length - 2, 0)} ${circumference - Math.max(length - 2, 0)}`,
      shift: -offset,
    };
    offset += length;
    return segment;
  });
  return (
    <div className="flex flex-col items-center gap-5">
      <svg viewBox="0 0 180 180" className="size-52" role="img" aria-label="OP visits by institution type chart">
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
          OP visits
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
  return (
    <div className="flex h-56 items-end justify-around gap-4 px-4">
      {data.map((item) => (
        <div key={item.label} className="flex min-w-0 flex-1 flex-col items-center gap-2">
          <span className="text-caption-1-medium text-text-secondary tabular-nums">
            {item.value.toLocaleString()}
          </span>
          <div
            className="w-full max-w-20 rounded-t-lg bg-accent-600 transition-[height] duration-500 ease-out motion-reduce:transition-none"
            style={{ height: `${item.value > 0 ? Math.max((item.value / max) * 150, 6) : 2}px` }}
          />
          <span className="w-full truncate text-center text-caption-1-regular text-text-tertiary" title={item.label}>
            {item.label}
          </span>
        </div>
      ))}
    </div>
  );
}

export function InstitutionTypesReportView() {
  const router = useRouter();
  const { data: schoolsData } = useSchoolOptions();
  const schools = schoolsData?.data ?? [];

  const [draftYearId, setDraftYearId] = useState<string | undefined>(undefined);
  const [appliedYearId, setAppliedYearId] = useState<string | undefined>(undefined);

  const firstInstitutionId = schools[0]?.id;
  const { data: yearsData } = useQuery({
    queryKey: ["academic-years", firstInstitutionId],
    queryFn: () =>
      api.academicYears({ institution_id: firstInstitutionId as string, per_page: 100 }),
    enabled: Boolean(firstInstitutionId),
  });
  const academicYears = yearsData?.data ?? [];

  const { data, isLoading } = useReportInstitutionTypes({
    academic_year_id: appliedYearId,
  });
  const rows = (data?.data ?? []) as unknown as InstitutionRow[];

  const typeByInstitutionId = useMemo(() => {
    const map = new Map<string, InstitutionKind>();
    for (const school of schools) {
      const raw = String(
        school.configuration?.institution_type ?? school.configuration?.type ?? "school",
      ).toLowerCase();
      map.set(
        school.id,
        raw === "college" || raw === "academy" ? raw : "school",
      );
    }
    return map;
  }, [schools]);

  const enriched = useMemo(
    () =>
      rows.map((row) => ({
        ...row,
        kind: typeByInstitutionId.get(row.institution_id) ?? ("school" as InstitutionKind),
        total_students: Number(row.total_students ?? 0),
        total_camps: Number(row.total_camps ?? 0),
        total_op_cases: Number(row.total_op_cases ?? 0),
      })),
    [rows, typeByInstitutionId],
  );

  const totals = useMemo(
    () => ({
      institutions: enriched.length,
      students: enriched.reduce((sum, row) => sum + row.total_students, 0),
      opVisits: enriched.reduce((sum, row) => sum + row.total_op_cases, 0),
      camps: enriched.reduce((sum, row) => sum + row.total_camps, 0),
    }),
    [enriched],
  );

  const byKind = useMemo(() => {
    const summary = {} as Record<
      InstitutionKind,
      { count: number; students: number; opVisits: number; camps: number }
    >;
    (Object.keys(KIND_META) as InstitutionKind[]).forEach((kind) => {
      summary[kind] = { count: 0, students: 0, opVisits: 0, camps: 0 };
    });
    for (const row of enriched) {
      const bucket = summary[row.kind];
      bucket.count += 1;
      bucket.students += row.total_students;
      bucket.opVisits += row.total_op_cases;
      bucket.camps += row.total_camps;
    }
    return summary;
  }, [enriched]);

  const [kindTab, setKindTab] = useState<InstitutionKind>("school");
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);
  const [search, setSearch] = useState("");

  const kindRows = enriched.filter((row) => row.kind === kindTab);
  const needle = search.trim().toLowerCase();
  const searchedKindRows = needle
    ? kindRows.filter(
        (row) =>
          row.institution_name.toLowerCase().includes(needle) ||
          row.institution_code.toLowerCase().includes(needle),
      )
    : kindRows;
  const kindTotal = searchedKindRows.length;
  const kindTotalPages = Math.max(Math.ceil(kindTotal / perPage), 1);
  const pagedKindRows = searchedKindRows.slice((page - 1) * perPage, page * perPage);

  const exportCsv = () => {
    const lines = [
      "institution,code,type,students,op_visits,camps",
      ...enriched.map((row) =>
        [
          csvEscape(row.institution_name),
          csvEscape(row.institution_code),
          csvEscape(KIND_META[row.kind].label),
          String(row.total_students),
          String(row.total_op_cases),
          String(row.total_camps),
        ].join(","),
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "institution-overview.csv";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const pageButtonClass = (active: boolean, disabled: boolean) =>
    cx(
      "flex h-9 min-w-9 items-center justify-center rounded-lg border px-2 text-body-2-medium outline-none transition-colors",
      "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
      active
        ? "border-accent-600 bg-accent-600 text-text-white"
        : "border-border-button-default bg-background-primary-default text-text-secondary hover:bg-background-secondary-hover",
      disabled && "cursor-not-allowed opacity-40 hover:bg-background-primary-default",
    );

  const columns: DataTableColumn<any>[] = [
    {
      id: "name", isRowHeader: true,
      header: "Name",
      cell: (row: any) => (
        <button
          type="button"
          onClick={() => router.push("/my-work/institutions")}
          className="block max-w-[220px] truncate rounded-sm text-left text-body-2-medium text-accent-600 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-border-focus-ring"
          title={row.institution_name}
        >
          {row.institution_name}
        </button>
      ),
    },
    { id: "students", header: "Students", cell: (row: any) => row.total_students.toLocaleString() },
    {
      id: "op_visits",
      header: "OP Visits",
      cell: (row: any) => (
        <span className="inline-flex rounded-md bg-accent-600 px-1.5 py-0.5 text-caption-1-medium text-text-white tabular-nums">
          {row.total_op_cases.toLocaleString()}
        </span>
      ),
    },
    { id: "camps", header: "Camps", cell: (row: any) => row.total_camps },
    {
      id: "avg",
      header: "Avg Visits/Student",
      cell: (row: any) => {
        const avg = row.total_students > 0 ? row.total_op_cases / row.total_students : 0;
        const label = avg > 0 ? String(Math.round(avg * 100) / 100) : "0";
        return (
          <span
            className={cx(
              "tabular-nums",
              avg > 1 ? "text-text-error-primary" : "text-text-secondary",
            )}
          >
            {label}
          </span>
        );
      },
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-title-2-semibold text-text-primary">
            <RiBuilding2Line className="size-6 text-accent-600" aria-hidden />
            Institution Overview
          </h1>
          <p className="mt-1 text-body-2-regular text-text-secondary">
            {totals.institutions} institutions · {totals.students.toLocaleString()} students ·{" "}
            {totals.opVisits.toLocaleString()} OP visits
          </p>
        </div>
        <Button variant="secondary" size="small" leadingIcon={RiFileExcel2Line} onClick={exportCsv}>
          Export CSV
        </Button>
      </div>

      {/* Year filter */}
      <SectionCard className="p-4 sm:p-5">
        <div className="grid grid-cols-1 items-end gap-3 md:grid-cols-[1fr_auto]">
          <div>
            <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Academic Year</label>
            <Select
              aria-label="Academic Year"
              selectedKey={draftYearId ?? "all"}
              onSelectionChange={(key) =>
                setDraftYearId(key && String(key) !== "all" ? String(key) : undefined)
              }
            >
              <SelectItem id="all">All Years</SelectItem>
              {academicYears.map((year) => (
                <SelectItem key={year.id} id={year.id}>{year.name}</SelectItem>
              ))}
            </Select>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="primary"
              size="small"
              leadingIcon={RiFilter3Line}
              onClick={() => {
                setAppliedYearId(draftYearId);
                setPage(1);
              }}
            >
              Apply
            </Button>
            <Button
              variant="secondary"
              size="small"
              onClick={() => {
                setDraftYearId(undefined);
                setAppliedYearId(undefined);
                setPage(1);
              }}
            >
              Clear
            </Button>
          </div>
        </div>
      </SectionCard>

      {/* KPI row */}
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        {[
          { label: "Total Institutions", value: totals.institutions, icon: RiBuilding2Line },
          { label: "Total Students", value: totals.students.toLocaleString(), icon: RiGraduationCapLine },
          { label: "Total OP Visits", value: totals.opVisits.toLocaleString(), icon: RiHeartPulseLine },
          { label: "Health Camps", value: totals.camps, icon: RiStethoscopeLine },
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

      {/* Type summary cards */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {(Object.keys(KIND_META) as InstitutionKind[]).map((kind) => {
          const meta = KIND_META[kind];
          const Icon = meta.icon;
          const summary = byKind[kind];
          const share = totals.opVisits > 0 ? (summary.opVisits / totals.opVisits) * 100 : 0;
          return (
            <SectionCard key={kind} className="p-5">
              <div className="flex items-center gap-3">
                <span
                  className={cx(
                    "flex size-10 shrink-0 items-center justify-center rounded-xl",
                    kind === "school" && "bg-accent-100",
                    kind === "college" && "bg-background-secondary-default",
                    kind === "academy" && "bg-background-secondary-default",
                  )}
                >
                  <Icon
                    className={cx(
                      "size-5",
                      kind === "college"
                        ? "text-state-success-text"
                        : kind === "academy"
                          ? "text-text-primary"
                          : "text-accent-600",
                    )}
                    aria-hidden
                  />
                </span>
                <div>
                  <p className="text-body-1-semibold text-text-primary">{meta.label}</p>
                  <p className="text-caption-1-regular text-text-tertiary">
                    {summary.count} {summary.count === 1 ? "institution" : "institutions"}
                  </p>
                </div>
              </div>
              <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                <div>
                  <p className="text-title-3-semibold text-text-primary tabular-nums">
                    {summary.students.toLocaleString()}
                  </p>
                  <p className="text-caption-1-regular text-text-tertiary">Students</p>
                </div>
                <div>
                  <p className="text-title-3-semibold text-text-primary tabular-nums">
                    {summary.opVisits.toLocaleString()}
                  </p>
                  <p className="text-caption-1-regular text-text-tertiary">OP Visits</p>
                </div>
                <div>
                  <p className="text-title-3-semibold text-text-primary tabular-nums">{summary.camps}</p>
                  <p className="text-caption-1-regular text-text-tertiary">Camps</p>
                </div>
              </div>
              <div className="mt-4">
                <div className="mb-1 flex items-center justify-between text-caption-1-regular text-text-tertiary">
                  <span>Share of OP visits</span>
                  <span className="tabular-nums">{share.toFixed(1)}%</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-chart-track">
                  <div
                    className="h-full rounded-full bg-accent-600 transition-[width] duration-500 ease-out motion-reduce:transition-none"
                    style={{ width: `${Math.min(share, 100)}%` }}
                  />
                </div>
              </div>
            </SectionCard>
          );
        })}
      </div>

      {/* Charts row */}
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-3">
        <SectionCard title="OP Visits by Type" className="p-5">
          <TypeDonut
            data={(Object.keys(KIND_META) as InstitutionKind[]).map((kind) => ({
              label: KIND_META[kind].label,
              value: byKind[kind].opVisits,
            }))}
          />
        </SectionCard>
        <SectionCard title="Students by Type" className="p-5">
          <VerticalBars
            data={(Object.keys(KIND_META) as InstitutionKind[]).map((kind) => ({
              label: KIND_META[kind].label,
              value: byKind[kind].students,
            }))}
          />
        </SectionCard>
        <BarList
          title="Top Institutions by OP Visits"
          description="Institutions ranked by total OP cases."
          data={[...enriched]
            .sort((a, b) => b.total_op_cases - a.total_op_cases)
            .slice(0, 8)
            .map((row) => ({ label: row.institution_name, value: row.total_op_cases }))}
          formatValue={(value) => String(value)}
          loading={isLoading}
        />
      </div>

      {/* Table + breakdown */}
      <SectionCard className="p-5">
        <div className="flex flex-col gap-4">
          <div role="tablist" aria-label="Institution type" className="flex flex-wrap items-center gap-5 border-b border-separator-border">
            {(Object.keys(KIND_META) as InstitutionKind[]).map((kind) => {
              const meta = KIND_META[kind];
              const Icon = meta.icon;
              const active = kindTab === kind;
              return (
                <button
                  key={kind}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setKindTab(kind);
                    setPage(1);
                  }}
                  className={cx(
                    "-mb-px flex items-center gap-1.5 border-b-2 pb-2 text-body-medium outline-none transition-colors",
                    "focus-visible:ring-2 focus-visible:ring-border-focus-ring rounded-sm",
                    active
                      ? "border-text-primary text-text-primary"
                      : "border-transparent text-text-secondary hover:text-text-primary",
                  )}
                >
                  <Icon className="size-4 shrink-0" aria-hidden />
                  {meta.label}
                  <span
                    className={cx(
                      "rounded-md px-1.5 py-0.5 text-caption-1-medium tabular-nums",
                      active
                        ? "bg-accent-600 text-text-white"
                        : "bg-background-secondary-default text-text-secondary",
                    )}
                  >
                    {byKind[kind].count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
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
                <div className="w-full sm:w-56">
                  <Input
                    value={search}
                    onChange={(value: string) => {
                      setSearch(value);
                      setPage(1);
                    }}
                    placeholder={`Search ${KIND_META[kindTab].plural}...`}
                    aria-label={`Search ${KIND_META[kindTab].label.toLowerCase()}`}
                  />
                </div>
              </div>

              <DataTable flush
                aria-label={`${KIND_META[kindTab].label} overview`}
                columns={columns}
                rows={pagedKindRows}
                rowId={(row: any) => row.institution_id}
                empty={
                  <EmptyState
                    title={`No ${KIND_META[kindTab].label.toLowerCase()} yet`}
                    body="Institutions of this type will appear here."
                  />
                }
              />

              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-body-2-regular text-text-secondary">
                  {kindTotal === 0
                    ? "Showing 0 of 0 entries"
                    : `Showing ${(page - 1) * perPage + 1} to ${Math.min(page * perPage, kindTotal)} of ${kindTotal} ${kindTotal === 1 ? "entry" : "entries"}`}
                </p>
                <nav aria-label="Institution pages" className="flex items-center gap-1.5">
                  <button type="button" aria-label="First page" className={pageButtonClass(false, page <= 1)} disabled={page <= 1} onClick={() => setPage(1)}>«</button>
                  <button type="button" aria-label="Previous page" className={pageButtonClass(false, page <= 1)} disabled={page <= 1} onClick={() => setPage((c) => Math.max(c - 1, 1))}>‹</button>
                  <span aria-current="page" className={pageButtonClass(true, false)}>{page}</span>
                  <button type="button" aria-label="Next page" className={pageButtonClass(false, page >= kindTotalPages)} disabled={page >= kindTotalPages} onClick={() => setPage((c) => Math.min(c + 1, kindTotalPages))}>›</button>
                  <button type="button" aria-label="Last page" className={pageButtonClass(false, page >= kindTotalPages)} disabled={page >= kindTotalPages} onClick={() => setPage(kindTotalPages)}>»</button>
                </nav>
              </div>
            </div>

            <SectionCard title="OP Visits Breakdown" className="p-5">
              <BarList
                title=""
                data={kindRows.map((row) => ({
                  label: row.institution_name,
                  value: row.total_op_cases,
                }))}
                formatValue={(value) => String(value)}
                loading={isLoading}
              />
            </SectionCard>
          </div>
        </div>
      </SectionCard>
    </div>
  );
}
