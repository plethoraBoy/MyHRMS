"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  CrosshairIcon,
  MinusSignIcon,
  PlusSignIcon,
  ShoppingCart01Icon,
} from "@hugeicons/core-free-icons";

import {
  RiAlertLine,
  RiArrowLeftLine,
  RiArrowRightLine,
  RiCalendarLine,
  RiFileTextLine,
  RiMessage3Line,
  RiShieldCheckLine,
  RiUserHeartLine,
} from "@/lib/icons";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { Avatar } from "@workspace/ui/components/base/avatar/avatar";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import {
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from "@workspace/ui/components/base/modal/modal";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { cx } from "@workspace/ui/utils/cx";
import { assessmentCamp, formatBmi, formatHeight, formatWeight, resultValue } from "@/lib/assessment-results";
import { formatDate, formatDateTime, initials } from "@workspace/shared/format";
import type {
  Enrollment,
  Guardian,
  HealthAssessment,
  OPCase,
  Student,
  StudentHealthRecord,
} from "@workspace/shared/types";
import {
  useOPCases,
  useStudent,
  useStudentAssessments,
  useStudentEnrollments,
  useStudentGuardians,
  useStudentHealthRecord,
} from "@workspace/api-client/hooks";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function fullName(student: Student): string {
  return [student.first_name, student.middle_name, student.last_name].filter(Boolean).join(" ");
}

function lastUpdateLabel(iso: string | null | undefined): string {
  if (!iso) return "Not recorded";
  const date = new Date(iso);
  const today = new Date();
  const sameDay =
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();
  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return sameDay ? `Today, ${time}` : `${formatDate(iso)}, ${time}`;
}

interface Visit {
  id: string;
  date: string;
  time: string | null;
  title: string;
  person: string;
  role: string;
  soon: boolean;
  camp?: string;
}

interface Region {
  id: string;
  label: string;
  shortLabel: string;
  x: number;
  y: number;
  dot: string;
  diagnosis: string;
  code?: string;
}

function buildRegions(
  student: Student,
  record: StudentHealthRecord | undefined,
  latest: HealthAssessment | undefined,
): Region[] {
  const alerts = student.medical_alerts?.trim();
  const growth = [
    record?.height_cm ? `${record.height_cm} cm` : null,
    record?.weight_kg ? `${record.weight_kg} kg` : null,
    record?.bmi ? `BMI ${record.bmi}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return [
    {
      id: "vision",
      label: "Vision",
      shortLabel: "Eyes",
      x: 54.5,
      y: 8.9,
      dot: "bg-chart-1",
      diagnosis: record?.vision_status ?? "Vision screening not recorded yet.",
    },
    {
      id: "dental",
      label: "Dental health",
      shortLabel: "Dental",
      x: 50,
      y: 15,
      dot: "bg-chart-8",
      diagnosis: record?.dental_status ?? "Dental screening not recorded yet.",
    },
    {
      id: "overall",
      label: "Overall health",
      shortLabel: "Overall",
      x: 52,
      y: 32.1,
      dot: "bg-chart-1",
      diagnosis:
        record?.overall_status ??
        latest?.observations ??
        "No overall health status recorded yet.",
      ...(alerts ? { code: "ALERT" } : {}),
    },
    {
      id: "growth",
      label: "Growth & nutrition",
      shortLabel: "Growth",
      x: 50,
      y: 44.6,
      dot: "bg-chart-8",
      diagnosis: growth || "Height, weight and BMI not recorded yet.",
    },
    {
      id: "mobility",
      label: "Right knee",
      shortLabel: "Right knee",
      x: 42,
      y: 73.6,
      dot: "bg-accent-600",
      diagnosis: alerts ?? "No mobility concerns recorded for this area.",
      ...(alerts ? { code: "NOTE" } : {}),
    },
    {
      id: "ankle",
      label: "Right ankle",
      shortLabel: "Ankle",
      x: 56,
      y: 86.8,
      dot: "bg-chart-8",
      diagnosis: "No ankle concerns recorded for this area.",
    },
  ];
}

function HugeIcon({ icon, className }: { icon: IconSvgElement; className?: string }) {
  return <HugeiconsIcon icon={icon} className={className} strokeWidth={1.5} aria-hidden />;
}

const PlusIcon = ({ className }: { className?: string }) => <HugeIcon icon={PlusSignIcon} className={className} />;
const MinusIcon = ({ className }: { className?: string }) => <HugeIcon icon={MinusSignIcon} className={className} />;
const Crosshair = ({ className }: { className?: string }) => <HugeIcon icon={CrosshairIcon} className={className} />;
const CartIcon = ({ className }: { className?: string }) => <HugeIcon icon={ShoppingCart01Icon} className={className} />;

/* ------------------------------------------------------------------ */
/* Body map (400 × 560 space)                                          */
/* ------------------------------------------------------------------ */

function BodyFigure({ kneeSelected }: { kneeSelected: boolean }) {
  const line =
    "fill-none stroke-text-secondary [stroke-width:1.6] [stroke-linecap:round] [stroke-linejoin:round]";
  return (
    <svg viewBox="0 0 400 560" className="size-full" role="img" aria-label="Student body map">
      <ellipse
        cx="200"
        cy="520"
        rx="132"
        ry="13"
        className="fill-none stroke-accent-600 opacity-50"
        strokeWidth="1.2"
      />

      {kneeSelected && (
        <path
          d="M150 292 C146 330 148 366 152 396 L184 396 C186 360 188 328 186 296 C176 286 160 284 150 292 Z"
          className="fill-chart-8 opacity-45"
        />
      )}

      <g className={line}>
        {/* head */}
        <path d="M166 52 C166 28 180 10 200 10 C220 10 234 28 234 52 C234 74 218 92 200 96 C182 92 166 74 166 52 Z" />
        <path d="M166 50 q-8 2 -7 9 q1 7 8 8" />
        <path d="M234 50 q8 2 7 9 q-1 7 -8 8" />
        <path d="M190 72 q10 6 20 0" />
        {/* neck + trapezius */}
        <path d="M186 92 L184 112 M214 92 L216 112" />
        <path d="M184 112 C168 118 152 126 140 138" />
        <path d="M216 112 C232 118 248 126 260 138" />
        {/* torso */}
        <path d="M140 138 C128 160 126 188 134 214 C140 242 148 262 146 286" />
        <path d="M260 138 C272 160 274 188 266 214 C260 242 252 262 254 286" />
        <path d="M146 286 C160 304 180 310 200 310 C220 310 240 304 254 286" />
        <path d="M158 182 C172 196 188 200 200 200 C212 200 228 196 242 182" />
        <path d="M200 200 L200 282" />
        <path d="M184 222 L216 222 M184 244 L216 244 M186 264 L214 264" />
        {/* left arm + hand */}
        <path d="M140 138 C122 168 112 212 114 258 C116 292 118 318 122 340" />
        <path d="M154 162 C140 206 134 252 140 298 C142 318 140 332 134 342" />
        <path d="M122 340 C114 354 118 368 130 368 C140 368 142 354 134 342 Z" />
        {/* right arm + hand (mirrored) */}
        <g transform="translate(400 0) scale(-1 1)">
          <path d="M140 138 C122 168 112 212 114 258 C116 292 118 318 122 340" />
          <path d="M154 162 C140 206 134 252 140 298 C142 318 140 332 134 342" />
          <path d="M122 340 C114 354 118 368 130 368 C140 368 142 354 134 342 Z" />
        </g>
        {/* left leg + shoe */}
        <path d="M150 292 C146 330 148 366 154 398 C160 428 162 456 164 486" />
        <path d="M186 296 C182 332 180 366 182 398 C184 430 186 458 188 486" />
        <path d="M164 486 C162 503 154 513 140 517 L136 524 L192 524 C194 510 192 498 188 486" />
        {/* right leg + shoe (mirrored) */}
        <g transform="translate(400 0) scale(-1 1)">
          <path d="M150 292 C146 330 148 366 154 398 C160 428 162 456 164 486" />
          <path d="M186 296 C182 332 180 366 182 398 C184 430 186 458 188 486" />
          <path d="M164 486 C162 503 154 513 140 517 L136 524 L192 524 C194 510 192 498 188 486" />
        </g>
        {/* kneecaps */}
        <ellipse cx="168" cy="400" rx="10" ry="13" />
        <ellipse cx="232" cy="400" rx="10" ry="13" />
      </g>

      {kneeSelected && (
        <g>
          <circle cx="168" cy="412" r="40" className="fill-chart-8 opacity-35 stroke-chart-8" strokeWidth="1.5" />
          <path
            d="M168 378 L168 408 M168 408 L156 438 M168 408 L180 438"
            className="fill-none stroke-accent-700"
            strokeWidth="4"
            strokeLinecap="round"
          />
          <ellipse cx="168" cy="406" rx="8" ry="12" className="fill-chart-8 stroke-accent-600" strokeWidth="1.5" />
          <circle cx="204" cy="382" r="9" className="fill-text-primary" />
          <path d="M201 379 L207 385 M207 379 L201 385" className="stroke-text-white" strokeWidth="1.7" strokeLinecap="round" />
        </g>
      )}
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/* Medication illustrations                                            */
/* ------------------------------------------------------------------ */

function MedArt({ variant }: { variant: number }) {
  const v = variant % 4;
  return (
    <svg viewBox="0 0 96 72" className="h-full w-full" aria-hidden>
      <ellipse cx="48" cy="62" rx="26" ry="4" className="fill-text-primary opacity-[0.07]" />
      {v === 0 && (
        <g>
          <rect x="42" y="8" width="12" height="9" rx="2" className="fill-text-primary" />
          <rect x="44" y="17" width="8" height="6" className="fill-border-button-hover" />
          <rect x="34" y="23" width="28" height="36" rx="7" className="fill-chart-8 stroke-chart-8" strokeWidth="1.5" />
          <rect x="39" y="34" width="18" height="14" rx="2" className="fill-background-primary-default" />
          <line x1="42" y1="39" x2="54" y2="39" className="stroke-border-button-hover" strokeWidth="1.5" />
          <line x1="42" y1="43" x2="51" y2="43" className="stroke-border-button-hover" strokeWidth="1.5" />
        </g>
      )}
      {v === 1 && (
        <g>
          <rect x="28" y="16" width="40" height="8" rx="3" className="fill-chart-8" />
          <rect x="26" y="24" width="44" height="34" rx="7" className="fill-chart-8 opacity-60 stroke-chart-8" strokeWidth="1.5" />
          <circle cx="40" cy="36" r="2.5" className="fill-chart-8" />
          <circle cx="50" cy="42" r="2.5" className="fill-chart-8" />
          <circle cx="58" cy="34" r="2.5" className="fill-chart-8" />
          <circle cx="46" cy="50" r="2.5" className="fill-chart-8" />
        </g>
      )}
      {v === 2 && (
        <g>
          <path d="M38 12 L58 12 L64 50 Q64 58 56 58 L40 58 Q32 58 32 50 Z" className="fill-chart-4 opacity-60 stroke-chart-4-active" strokeWidth="1.5" />
          <rect x="40" y="52" width="16" height="7" rx="2" className="fill-chart-4-active" />
          <line x1="40" y1="28" x2="56" y2="28" className="stroke-chart-4-active" strokeWidth="1.5" />
          <line x1="40" y1="34" x2="52" y2="34" className="stroke-chart-4-active" strokeWidth="1.5" />
        </g>
      )}
      {v === 3 && (
        <g>
          <rect x="34" y="14" width="20" height="44" rx="3" className="fill-background-primary-default stroke-border-button-hover" strokeWidth="1.5" />
          <rect x="54" y="22" width="10" height="36" className="fill-background-secondary-default stroke-border-button-hover" strokeWidth="1" />
          <line x1="38" y1="24" x2="50" y2="24" className="stroke-border-button-hover" strokeWidth="1.5" />
          <line x1="38" y1="30" x2="48" y2="30" className="stroke-border-button-hover" strokeWidth="1.5" />
          <rect x="38" y="38" width="12" height="8" rx="1.5" className="fill-chart-1" />
        </g>
      )}
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

type InfoPanel = "guardians" | "enrollments" | "assessments";

export function StudentProfileView({ studentId }: { studentId: string }) {
  const [selectedRegion, setSelectedRegion] = useState("mobility");
  const [zoom, setZoom] = useState(1);
  const [visitIndex, setVisitIndex] = useState(0);
  const [infoPanel, setInfoPanel] = useState<InfoPanel | null>(null);

  const { data: studentRes, isError, refetch } = useStudent(studentId ? studentId : null);
  const student = studentRes?.data;
  const { data: enrollmentsRes } = useStudentEnrollments(studentId ? studentId : null);
  const { data: guardiansRes } = useStudentGuardians(studentId ? studentId : null);
  const { data: healthRecordRes } = useStudentHealthRecord(studentId ? studentId : null);
  const { data: assessmentsRes } = useStudentAssessments(studentId ? studentId : null);
  const { data: casesRes } = useOPCases({ per_page: 100, search: student?.student_id }, Boolean(student));

  const enrollments: Enrollment[] = enrollmentsRes?.data ?? [];
  const guardians: Guardian[] = guardiansRes?.data ?? [];
  const healthRecord: StudentHealthRecord | undefined = healthRecordRes?.data;
  const assessments: HealthAssessment[] = assessmentsRes?.data ?? [];
  const cases: OPCase[] = (casesRes?.data ?? []).filter((c: OPCase) => c.student_id_ref === studentId);

  const visits: Visit[] = useMemo(() => {
    const fromAssessments: Visit[] = assessments.map((a) => ({
      id: a.id,
      date: a.assessment_date,
      time: null,
      title: a.observations ?? `Health assessment · ${a.status}`,
      person: a.assessor_name,
      role: "Assessor",
      soon: false,
      camp: assessmentCamp(a.results) || undefined,
    }));
    const fromCases: Visit[] = cases.map((c) => ({
      id: c.id,
      date: c.visit_date,
      time: c.visit_time,
      title: c.diagnosis ?? c.symptoms ?? `Health room visit · ${c.case_number}`,
      person: c.referred_to ?? "Health room",
      role: c.referred_to ? "Referred to" : "Health room visit",
      soon: c.status === "open" || c.status === "in_treatment",
    }));
    return [...fromAssessments, ...fromCases].sort((a, b) => b.date.localeCompare(a.date));
  }, [assessments, cases]);

  if (isError) {
    return (
      <SectionCard bodyClassName="p-5">
        <ErrorState
          title="Could not load student"
          message="The student profile request failed. Check your connection and try again."
          retry={<Button variant="secondary" size="small" onClick={() => void refetch()}>Try again</Button>}
        />
      </SectionCard>
    );
  }
  if (!student) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading student profile">
        <Skeleton shape="text" className="h-8 w-64" />
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="flex flex-col gap-4">
            <Skeleton shape="rect" className="h-96 w-full rounded-3xl" />
            <Skeleton shape="rect" className="h-64 w-full rounded-3xl" />
          </div>
          <div className="flex flex-col gap-4">
            <Skeleton shape="rect" className="h-48 w-full rounded-3xl" />
            <Skeleton shape="rect" className="h-40 w-full rounded-3xl" />
          </div>
        </div>
      </div>
    );
  }

  const regions = buildRegions(student, healthRecord, assessments[0]);
  const region = regions.find((r) => r.id === selectedRegion) ?? regions[4];
  const regionIndex = regions.findIndex((r) => r.id === region.id);
  const cycleRegion = (dir: 1 | -1) => {
    const next = (regionIndex + dir + regions.length) % regions.length;
    setSelectedRegion(regions[next].id);
  };

  const primaryGuardian = guardians.find((g) => g.is_primary) ?? guardians[0];
  const guardianName = primaryGuardian?.name ?? student.guardian_primary_name;
  const guardianPhone = primaryGuardian?.phone ?? student.guardian_primary_phone;
  const guardianEmail = primaryGuardian?.email ?? student.guardian_primary_email;

  const latestAssessment = assessments[0];
  const medCases = cases.filter((c) => c.medication_issued).slice(0, 4);
  const totalResults = assessments.length + cases.length;
  const visibleVisits = visits.slice(visitIndex, visitIndex + 3);
  const stepperDate = visibleVisits[0]?.date ?? latestAssessment?.assessment_date;

  const messageGuardian = () => {
    if (guardianPhone) {
      window.location.href = `tel:${guardianPhone}`;
    } else {
      toast.success("No guardian phone number recorded yet.");
    }
  };

  // Vitals: the health record wins; otherwise fall back to the latest
  // assessment's results (the same numbers the Health Assessments page shows).
  const latestResults = latestAssessment?.results;
  const vitalHeight = healthRecord?.height_cm ?? resultValue(latestResults, "height_cm", "height");
  const vitalWeight = healthRecord?.weight_kg ?? resultValue(latestResults, "weight_kg", "weight");
  const vitalBmi = healthRecord?.bmi ?? formatBmi(latestResults);
  const vitalsFromAssessment = !healthRecord?.height_cm && !healthRecord?.weight_kg && Boolean(vitalHeight || vitalWeight || vitalBmi);

  const detailRows: Array<[string, string]> = [
    ["Student ID", student.student_id],
    ["Date of birth", formatDate(student.date_of_birth ?? null)],
    ["Gender", student.gender ?? "–"],
    ["Admission", formatDate(student.admission_date)],
    ["Status", student.status.charAt(0).toUpperCase() + student.status.slice(1)],
  ];

  const followUps = [
    ...assessments
      .filter((a) => a.follow_up_required)
      .map((a) => ({
        id: a.id,
        date: a.follow_up_date ?? a.assessment_date,
        label: a.observations ?? `Assessment by ${a.assessor_name}`,
        kind: "Assessment",
      })),
    ...cases
      .filter((c) => c.follow_up_date && c.status !== "closed" && c.status !== "cancelled")
      .map((c) => ({
        id: c.id,
        date: c.follow_up_date as string,
        label: c.diagnosis ?? c.symptoms ?? c.case_number,
        kind: "Health room",
      })),
  ]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 3);

  const bmiNumber = Number(vitalBmi);
  const bmiPct = Number.isFinite(bmiNumber)
    ? Math.min(100, Math.max(0, ((bmiNumber - 12) / 18) * 100))
    : null;

  const timelineVisits = [...visits].reverse().slice(-8);

  const infoTitles: Record<InfoPanel, string> = {
    guardians: "Guardians",
    enrollments: "Enrollments",
    assessments: "Health assessments",
  };

  const infoRows: Array<{ panel: InfoPanel; label: string; count: number }> = [
    { panel: "guardians", label: "Guardian contacts and pickup permissions", count: guardians.length },
    { panel: "enrollments", label: "Enrollment history", count: enrollments.length },
    { panel: "assessments", label: "Health assessments and follow-ups", count: totalResults },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Link
          href="/my-work/students"
          className="inline-flex w-fit items-center gap-1 rounded-sm text-caption-1-medium text-text-secondary outline-none hover:text-text-primary focus-visible:ring-2 focus-visible:ring-border-focus-ring"
        >
          <RiArrowLeftLine className="size-3.5" aria-hidden />
          Students
        </Link>
        <PageHeader
          title={fullName(student)}
          description={`${student.student_id} · ${student.status.charAt(0).toUpperCase() + student.status.slice(1)} · ${student.gender ? student.gender.replaceAll("_", " ") : "Gender not recorded"}`}
          actions={
            <Button variant="secondary" size="small" leadingIcon={RiMessage3Line} onClick={messageGuardian}>
              Contact guardian
            </Button>
          }
        />
      </div>

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        {/* Main column */}
        <div className="flex min-w-0 flex-col gap-4">
          <SectionCard
            title="Body map"
            description="Pick a marker to see what was recorded for that area."
            bodyClassName="p-5"
          >
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {regions.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      aria-pressed={region.id === r.id}
                      onClick={() => setSelectedRegion(r.id)}
                      className={cx(
                        "flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-caption-1-medium outline-none transition-colors",
                        "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                        region.id === r.id
                          ? "border-border-button-hover bg-background-secondary-default text-text-primary"
                          : "border-border-button-default text-text-secondary hover:bg-background-secondary-hover hover:text-text-primary",
                      )}
                    >
                      <span aria-hidden className={cx("size-2 shrink-0 rounded-full", r.dot)} />
                      {r.shortLabel}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    variant="secondary"
                    size="xs"
                    iconOnly
                    leadingIcon={PlusIcon}
                    aria-label="Zoom in"
                    onClick={() => setZoom((z) => Math.min(1.6, Number((z + 0.2).toFixed(1))))}
                  />
                  <Button
                    variant="secondary"
                    size="xs"
                    iconOnly
                    leadingIcon={MinusIcon}
                    aria-label="Zoom out"
                    onClick={() => setZoom((z) => Math.max(0.8, Number((z - 0.2).toFixed(1))))}
                  />
                  <Button
                    variant="secondary"
                    size="xs"
                    iconOnly
                    leadingIcon={Crosshair}
                    aria-label="Reset view"
                    onClick={() => setZoom(1)}
                  />
                </div>
              </div>

              <div className="relative mx-auto w-full max-w-[360px] overflow-hidden">
                <div
                  className="relative aspect-[400/560] w-full origin-center"
                  style={{ transform: `scale(${zoom})` }}
                >
                  <BodyFigure kneeSelected={region.id === "mobility"} />
                  {regions.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      aria-label={`${r.label}: ${r.diagnosis}`}
                      aria-pressed={region.id === r.id}
                      onClick={() => setSelectedRegion(r.id)}
                      className={cx(
                        "absolute z-10 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background-primary-default shadow-card outline-none",
                        "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                        r.dot,
                        region.id === r.id &&
                          "ring-2 ring-text-primary ring-offset-2 ring-offset-background-secondary-default",
                      )}
                      style={{ left: `${r.x}%`, top: `${r.y}%` }}
                    />
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-border-button-default p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-body-1-semibold text-text-primary">{region.label}</h3>
                  <p className="text-caption-1-regular text-text-tertiary">
                    Last update:{" "}
                    <span className="font-medium text-text-secondary">
                      {lastUpdateLabel(healthRecord?.updated_at ?? latestAssessment?.assessment_date)}
                    </span>
                  </p>
                </div>
                <p className="mt-2 text-body-2-regular text-text-primary">
                  {region.code && (
                    <span className="me-1 font-semibold text-text-secondary">[{region.code}]</span>
                  )}
                  {region.diagnosis}
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-1">
                  <Button variant="ghost" size="xs" leadingIcon={RiArrowLeftLine} onClick={() => cycleRegion(-1)}>
                    Previous area
                  </Button>
                  <Button variant="ghost" size="xs" trailingIcon={RiArrowRightLine} onClick={() => cycleRegion(1)}>
                    Next area
                  </Button>
                </div>
              </div>
            </div>
          </SectionCard>

          <SectionCard
            title="Recent visits"
            description={`${visits.length} assessments and health room visits`}
            action={
              <Link
                href="/my-work/op-cases"
                className="rounded-sm text-caption-1-medium text-text-secondary outline-none hover:text-text-primary focus-visible:ring-2 focus-visible:ring-border-focus-ring"
              >
                Open OP cases
              </Link>
            }
            bodyClassName="p-5"
          >
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-1.5">
                <Button
                  variant="secondary"
                  size="xs"
                  iconOnly
                  leadingIcon={RiArrowLeftLine}
                  aria-label="Earlier visits"
                  disabled={visitIndex === 0}
                  onClick={() => setVisitIndex((v) => Math.max(0, v - 1))}
                />
                <span className="flex-1 text-center text-caption-1-medium text-text-secondary">
                  {stepperDate ? formatDate(stepperDate) : "No visits yet"}
                </span>
                <Button
                  variant="secondary"
                  size="xs"
                  iconOnly
                  leadingIcon={RiArrowRightLine}
                  aria-label="Later visits"
                  disabled={visitIndex + 3 >= visits.length}
                  onClick={() => setVisitIndex((v) => Math.min(Math.max(0, visits.length - 3), v + 1))}
                />
                <Link
                  href="/my-work/op-cases"
                  aria-label="Open cases calendar"
                  className="flex size-6 items-center justify-center rounded-sm text-text-secondary outline-none hover:bg-background-secondary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                >
                  <RiCalendarLine className="size-4" aria-hidden />
                </Link>
              </div>

              <div className="flex flex-col gap-2.5">
                {visibleVisits.length > 0 ? (
                  visibleVisits.map((visit) => (
                    <article key={visit.id} className="rounded-xl border border-border-button-default p-3.5">
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption-1-regular text-text-tertiary">
                        {visit.soon && <StatusBadge tone="info">Upcoming</StatusBadge>}
                        <span className="tabular-nums">
                          {visit.time ? `${visit.time} · ${formatDate(visit.date)}` : formatDate(visit.date)}
                        </span>
                        <span aria-hidden>·</span>
                        <span>{visit.role}</span>
                        {visit.camp && (
                          <>
                            <span aria-hidden>·</span>
                            <span className="truncate">{visit.camp}</span>
                          </>
                        )}
                      </p>
                      <h3 className="mt-1.5 text-body-2-semibold text-text-primary">{visit.title}</h3>
                      <div className="mt-2.5 flex items-center gap-2">
                        <Avatar size="sm" initials={initials(visit.person)} aria-hidden />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-body-2-medium text-text-primary">{visit.person}</span>
                          <span className="block text-caption-1-regular text-text-tertiary">{visit.role}</span>
                        </span>
                        <Button
                          variant="ghost"
                          size="xs"
                          iconOnly
                          leadingIcon={RiMessage3Line}
                          aria-label={`Contact ${visit.person}`}
                          onClick={messageGuardian}
                        />
                      </div>
                    </article>
                  ))
                ) : (
                  <EmptyState title="No visits recorded" body="Assessments and health room visits will appear here." />
                )}
              </div>

              {timelineVisits.length > 0 && (
                <div className="relative mx-auto w-full max-w-[470px] px-2 pb-1">
                  <div aria-hidden className="absolute inset-x-6 top-[5px] border-t border-separator-border" />
                  <div className="relative flex items-start justify-between">
                    {timelineVisits.map((visit) => {
                      const descIndex = visits.findIndex((v) => v.id === visit.id);
                      const isActive = descIndex === visitIndex;
                      return (
                        <button
                          key={visit.id}
                          type="button"
                          aria-label={`${visit.title} on ${formatDate(visit.date)}`}
                          aria-pressed={isActive}
                          onClick={() => setVisitIndex(Math.max(0, descIndex))}
                          className={cx(
                            "size-[11px] shrink-0 rounded-full border-2 border-background-primary-default shadow-card outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                            isActive ? "scale-125 bg-accent-600" : visit.soon ? "bg-notification-warning-foreground" : "bg-accent-300",
                          )}
                        />
                      );
                    })}
                  </div>
                  <div className="mt-1.5 flex justify-between text-caption-2-regular text-text-tertiary">
                    <span>{formatDate(timelineVisits[0].date)}</span>
                    <span>{formatDate(timelineVisits[timelineVisits.length - 1].date)}</span>
                  </div>
                </div>
              )}
            </div>
          </SectionCard>

          <SectionCard title="Follow-ups" description="Scheduled reviews from assessments and health room cases." bodyClassName="p-5">
            {followUps.length > 0 ? (
              <ul className="flex flex-col divide-y divide-separator-border">
                {followUps.map((item) => (
                  <li key={item.id} className="flex items-center gap-2.5 py-2.5 first:pt-0 last:pb-0">
                    <span className="flex size-9 shrink-0 flex-col items-center justify-center rounded-lg bg-accent-100 text-accent-800">
                      <span className="text-caption-2-medium">
                        {new Date(item.date).getDate()}
                      </span>
                      <span className="text-caption-2-medium">
                        {new Date(item.date).toLocaleDateString("en-GB", { month: "short" })}
                      </span>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body-2-medium text-text-primary">{item.label}</span>
                      <span className="block text-caption-1-regular text-text-tertiary">
                        {item.kind} · {formatDate(item.date)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-body-2-regular text-text-secondary">
                No follow-ups scheduled. The next screening will appear here.
              </p>
            )}
          </SectionCard>
        </div>

        {/* Side column */}
        <div className="flex min-w-0 flex-col gap-4">
          <SectionCard
            title="Vitals"
            description={
              vitalsFromAssessment && latestAssessment
                ? `From assessment · ${formatDate(latestAssessment.assessment_date)}`
                : healthRecord?.updated_at
                  ? `Updated ${formatDate(healthRecord.updated_at)}`
                  : "Not recorded yet"
            }
            bodyClassName="p-5"
          >
            <dl className="flex flex-col gap-2">
              <div className="flex items-baseline justify-between gap-3 text-body-2-regular">
                <dt className="text-text-tertiary">Height</dt>
                <dd className="font-medium tabular-nums text-text-primary">
                  {vitalHeight ? `${vitalHeight} cm` : "–"}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3 text-body-2-regular">
                <dt className="text-text-tertiary">Weight</dt>
                <dd className="font-medium tabular-nums text-text-primary">
                  {vitalWeight ? `${vitalWeight} kg` : "–"}
                </dd>
              </div>
              <div>
                <div className="flex items-baseline justify-between gap-3 text-body-2-regular">
                  <dt className="text-text-tertiary">BMI</dt>
                  <dd className="font-medium tabular-nums text-text-primary">{vitalBmi || "–"}</dd>
                </div>
                <div
                  role="meter"
                  aria-label="Body mass index"
                  aria-valuemin={12}
                  aria-valuemax={30}
                  aria-valuenow={Number.isFinite(bmiNumber) ? bmiNumber : undefined}
                  className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-chart-track"
                >
                  {bmiPct !== null && (
                    <div className="h-full rounded-full bg-accent-600" style={{ width: `${bmiPct}%` }} />
                  )}
                </div>
                <div className="mt-1 flex justify-between text-caption-2-regular text-text-tertiary" aria-hidden>
                  <span>12</span>
                  <span>30</span>
                </div>
              </div>
            </dl>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <StatusBadge tone={healthRecord?.vision_status ? "info" : "neutral"}>
                Vision: {healthRecord?.vision_status ?? "Not recorded"}
              </StatusBadge>
              <StatusBadge tone={healthRecord?.dental_status ? "success" : "neutral"}>
                Dental: {healthRecord?.dental_status ?? "Not recorded"}
              </StatusBadge>
            </div>
            <div className="mt-4 border-t border-separator-border pt-3">
              <p className="flex items-center gap-1.5 text-caption-1-semibold text-text-tertiary">
                <RiAlertLine className="size-3.5" aria-hidden /> Care notes
              </p>
              <p className="mt-1 text-body-2-regular text-text-secondary">
                {student.medical_alerts ??
                  latestAssessment?.observations ??
                  "No care notes recorded for this student yet."}
              </p>
            </div>
          </SectionCard>

          <SectionCard title="Guardian" bodyClassName="p-5">
            <div className="flex items-center gap-3">
              <Avatar size="lg" initials={guardianName ? initials(guardianName) : "?"} aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="truncate text-body-medium text-text-primary">
                  {guardianName ?? "No guardian recorded"}
                </p>
                <p className="truncate text-caption-1-regular text-text-tertiary">
                  {primaryGuardian?.relationship ?? "Primary contact"}
                </p>
                {guardianPhone && (
                  <p className="truncate text-caption-1-regular text-text-secondary">{guardianPhone}</p>
                )}
                {guardianEmail && (
                  <p className="truncate text-caption-1-regular text-text-tertiary">{guardianEmail}</p>
                )}
              </div>
              <Button
                variant="ghost"
                size="xs"
                iconOnly
                leadingIcon={RiMessage3Line}
                aria-label="Contact guardian"
                onClick={messageGuardian}
              />
            </div>
          </SectionCard>

          <SectionCard
            title="Medication"
            description="Issued during health room visits."
            action={
              <Link
                href="/my-work/medicines"
                className="rounded-sm text-caption-1-medium text-text-secondary outline-none hover:text-text-primary focus-visible:ring-2 focus-visible:ring-border-focus-ring"
              >
                Open medicines
              </Link>
            }
            bodyClassName="p-5"
          >
            {medCases.length > 0 ? (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {medCases.map((c, index) => (
                  <article key={c.id} className="rounded-xl border border-border-button-default p-3">
                    <div className="flex items-start justify-between gap-1">
                      <div className="min-w-0">
                        <h3 className="truncate text-body-2-semibold text-text-primary">
                          {(c.treatment ?? "Medication issued").split(/[.\n]/)[0].slice(0, 26)}
                        </h3>
                        <p className="text-caption-1-regular text-text-tertiary">
                          {c.case_number} · {formatDate(c.visit_date)}
                        </p>
                      </div>
                      <Button
                        variant="ghost"
                        size="xs"
                        iconOnly
                        leadingIcon={CartIcon}
                        aria-label={`Add ${c.case_number} medication to care kit`}
                        onClick={() => toast.success("Added to care kit.")}
                      />
                    </div>
                    <div className="mt-2 h-16 rounded-lg bg-background-secondary-default p-1.5">
                      <MedArt variant={index} />
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <p className="text-body-2-regular text-text-secondary">
                No medication issued. Medication from health room visits will appear here.
              </p>
            )}
          </SectionCard>

          <SectionCard title="Additional information" bodyClassName="p-5">
            <div className="flex flex-col gap-1">
              {infoRows.map((row) => (
                <button
                  key={row.panel}
                  type="button"
                  onClick={() => setInfoPanel(row.panel)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-start outline-none hover:bg-background-secondary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                >
                  <RiFileTextLine className="size-4 shrink-0 text-text-tertiary" aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-body-2-regular text-text-secondary">
                    {row.label}
                  </span>
                  <span className="shrink-0 text-caption-1-regular tabular-nums text-text-tertiary">
                    {row.count}
                  </span>
                </button>
              ))}
            </div>
          </SectionCard>

          <SectionCard title="Student details" bodyClassName="p-5">
            <dl className="flex flex-col divide-y divide-separator-border">
              {detailRows.map(([label, value]) => (
                <div key={label} className="flex items-baseline justify-between gap-3 py-1.5 first:pt-0 last:pb-0">
                  <dt className="text-caption-1-regular text-text-tertiary">{label}</dt>
                  <dd className="truncate text-body-2-medium text-text-primary">{value}</dd>
                </div>
              ))}
            </dl>
          </SectionCard>
        </div>
      </div>

      {/* Detail modals */}
      {infoPanel && (
        <Modal
          size="md"
          aria-label={infoTitles[infoPanel]}
          isOpen
          onOpenChange={(open) => !open && setInfoPanel(null)}
        >
          <ModalHeader title={infoTitles[infoPanel]} description={fullName(student)} />
          <ModalBody className="flex flex-col gap-3 py-2">
            {infoPanel === "guardians" &&
              (guardians.length > 0 ? (
                guardians.map((g) => (
                  <div key={g.id} className="flex items-start gap-3 rounded-2xl border border-separator-border p-3.5">
                    <Avatar size="md" initials={initials(g.name)} aria-hidden />
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-1.5 text-body-medium font-medium text-text-primary">
                        {g.name}
                        {g.is_primary && <StatusBadge tone="info">Primary</StatusBadge>}
                        {g.can_pick_up && <StatusBadge tone="success">Can pick up</StatusBadge>}
                      </p>
                      <p className="text-caption-1-regular text-text-tertiary">{g.relationship}</p>
                      <p className="mt-1 truncate text-body-2-regular text-text-secondary">
                        {g.phone ? `Phone ${g.phone}` : "No phone"}
                        {g.email ? ` · ${g.email}` : ""}
                        {g.address ? ` · ${g.address}` : ""}
                      </p>
                    </div>
                    <RiUserHeartLine className="size-4 shrink-0 text-text-tertiary" aria-hidden />
                  </div>
                ))
              ) : (
                <EmptyState
                  icon={RiUserHeartLine}
                  title="No guardians recorded"
                  body="Add a guardian from the student record to show contacts here."
                />
              ))}

            {infoPanel === "enrollments" &&
              (enrollments.length > 0 ? (
                <ul className="flex flex-col divide-y divide-separator-border">
                  {enrollments.map((e) => (
                    <li key={e.id} className="flex items-center justify-between gap-3 py-3">
                      <div className="min-w-0">
                        <p className="truncate text-body-medium text-text-primary">{e.academic_year_id}</p>
                        <p className="text-caption-1-regular text-text-tertiary">
                          {e.class_id ?? "No class"} · {e.section_id ?? "No section"} · from {formatDate(e.enrolled_from)}
                          {e.enrolled_to ? ` to ${formatDate(e.enrolled_to)}` : ""}
                        </p>
                      </div>
                      <StatusBadge tone={e.status === "active" ? "success" : "neutral"}>{e.status}</StatusBadge>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState title="No enrollments recorded" body="Enrollment history will appear here." />
              ))}

            {infoPanel === "assessments" &&
              (assessments.length > 0 ? (
                <ul className="flex flex-col divide-y divide-separator-border">
                  {assessments.map((a) => (
                    <li key={a.id} className="flex items-start justify-between gap-3 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body-medium text-text-primary">
                          {formatDate(a.assessment_date)}
                          <span className="text-caption-1-regular text-text-tertiary">by {a.assessor_name}</span>
                        </p>
                        <p className="truncate text-caption-1-regular text-text-tertiary" title={a.observations ?? undefined}>
                          {a.observations ?? "No observations recorded"}
                        </p>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {(
                            [
                              ["Height", formatHeight(a.results)],
                              ["Weight", formatWeight(a.results)],
                              ["BMI", formatBmi(a.results)],
                              ["Camp", assessmentCamp(a.results)],
                            ] as const
                          )
                            .filter(([, value]) => value)
                            .map(([label, value]) => (
                              <span
                                key={label}
                                className="rounded-full border border-separator-border bg-background-secondary-default px-2 py-0.5 text-caption-2-medium text-text-secondary"
                              >
                                {label} <span className="tabular-nums text-text-primary">{value}</span>
                              </span>
                            ))}
                        </div>
                        {a.referral && (
                          <p className="mt-1 truncate text-caption-1-regular text-text-secondary">Referral: {a.referral}</p>
                        )}
                        <p className="mt-1 text-caption-2-regular text-text-tertiary">
                          Updated {formatDateTime(a.updated_at)}
                          {a.follow_up_required && a.follow_up_date
                            ? ` · Follow-up ${formatDate(a.follow_up_date)}`
                            : ""}
                        </p>
                      </div>
                      <StatusBadge tone={a.status === "published" ? "success" : a.status === "submitted" ? "info" : "neutral"}>
                        {a.status}
                      </StatusBadge>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState
                  icon={RiShieldCheckLine}
                  title="No health assessments"
                  body="Completed health assessments will appear here."
                />
              ))}
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" size="small" onClick={() => setInfoPanel(null)}>
              Close
            </Button>
          </ModalFooter>
        </Modal>
      )}
    </div>
  );
}
