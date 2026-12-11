import type {
  ApplicationRow,
  AttendanceRecord,
  Department,
  Employee,
  GoalRow,
  LeaveApplication,
  LeaveBalance,
  LeaveType,
  PayrollRunRow,
  PayslipRow,
  PerformanceCycleRow,
  RequisitionRow,
  ReviewRow,
  StageRow,
  WorkforceAnalyticsResponse,
} from "@workspace/shared/types";
import { humanize } from "@workspace/shared/format";

import type { ActiveDay } from "@workspace/ui/components/application/charts/charts/activity-charts";
import type { PerformanceMetric } from "@workspace/ui/components/application/charts/charts/performance-chart";
import type {
  CategoryPoint,
  MatrixCell,
  StagePoint,
} from "@workspace/ui/components/application/charts/chart-types";

/* ------------------------------------------------------------------ */
/* Shared helpers                                                      */
/* ------------------------------------------------------------------ */

export function monthKey(value: string): string {
  return value.slice(0, 7);
}

export function lastMonthKeys(count: number, now = new Date()): string[] {
  const keys: string[] = [];
  for (let index = count - 1; index >= 0; index -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth() - index, 1);
    keys.push(`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`);
  }
  return keys;
}

export function monthShortLabel(key: string): string {
  const date = new Date(`${key}-01T00:00:00`);
  return Number.isNaN(date.getTime()) ? key : date.toLocaleDateString(undefined, { month: "short" });
}

export function monthEnd(key: string): string {
  const [year, month] = key.split("-").map(Number);
  const date = new Date(year, month, 0);
  return `${key}-${String(date.getDate()).padStart(2, "0")}`;
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function isoWeekday(value: string | Date): number {
  const date = typeof value === "string" ? new Date(`${value.slice(0, 10)}T00:00:00`) : value;
  return (date.getDay() + 6) % 7;
}

function sortByValue(rows: CategoryPoint[]): CategoryPoint[] {
  return [...rows].sort((a, b) => b.value - a.value);
}

/* ------------------------------------------------------------------ */
/* Workforce                                                           */
/* ------------------------------------------------------------------ */

export interface WorkforceMonth {
  label: string;
  headcount: number;
  joiners: number;
}

export interface WorkforceAnalytics {
  total: number;
  active: number;
  probation: number;
  suspended: number;
  terminated: number;
  newJoiners: number;
  activeRate: number;
  growth: WorkforceMonth[];
  departments: CategoryPoint[];
  statuses: CategoryPoint[];
}

export function aggregateWorkforce(
  employees: Employee[],
  departments: Department[],
  now = new Date(),
): WorkforceAnalytics {  const departmentNames = new Map(departments.map((department) => [department.id, department.name]));
  const count = (status: Employee["status"]) => employees.filter((e) => e.status === status).length;
  const active = count("active");
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - 30);
  const cutoffIso = cutoff.toISOString().slice(0, 10);

  const months = lastMonthKeys(12, now);
  const growth = months.map((key) => {
    const end = monthEnd(key);
    return {
      label: monthShortLabel(key),
      headcount: employees.filter((employee) => employee.joining_date <= end).length,
      joiners: employees.filter((employee) => monthKey(employee.joining_date) === key).length,
    };
  });

  const byDepartment = new Map<string, number>();
  for (const employee of employees) {
    const label = employee.department_id
      ? (departmentNames.get(employee.department_id) ?? "Unknown department")
      : "Unassigned";
    byDepartment.set(label, (byDepartment.get(label) ?? 0) + 1);
  }

  return {
    total: employees.length,
    active,
    probation: count("probation"),
    suspended: count("suspended"),
    terminated: count("terminated"),
    newJoiners: employees.filter((employee) => employee.joining_date >= cutoffIso).length,
    activeRate: employees.length === 0 ? 0 : (active / employees.length) * 100,
    growth,
    departments: sortByValue(
      [...byDepartment.entries()].map(([label, value]) => ({ label, value })),
    ),
    statuses: sortByValue([
      { label: "Active", value: active },
      { label: "Probation", value: count("probation") },
      { label: "Suspended", value: count("suspended") },
      { label: "Terminated", value: count("terminated") },
    ]),
  };
}

/** Adapts the employee service's aggregate response to the chart model. */
export function mapWorkforceAnalytics(
  response: WorkforceAnalyticsResponse,
  departments: Department[],
): WorkforceAnalytics {
  const departmentNames = new Map(departments.map((department) => [department.id, department.name]));
  const statusCount = (status: string) =>
    response.by_status.find((bucket) => bucket.status === status)?.count ?? 0;
  const active = statusCount("active");

  return {
    total: response.total,
    active,
    probation: statusCount("probation"),
    suspended: statusCount("suspended"),
    terminated: statusCount("terminated"),
    newJoiners: response.new_joiners,
    activeRate: response.total === 0 ? 0 : (active / response.total) * 100,
    growth: response.monthly.map((month) => ({
      label: monthShortLabel(month.month),
      headcount: month.headcount,
      joiners: month.joiners,
    })),
    departments: sortByValue(
      response.by_department.map((bucket) => ({
        label: bucket.department_id
          ? (departmentNames.get(bucket.department_id) ?? "Unknown department")
          : "Unassigned",
        value: bucket.count,
      })),
    ),
    statuses: sortByValue(
      response.by_status.map((bucket) => ({
        label: bucket.status.charAt(0).toUpperCase() + bucket.status.slice(1),
        value: bucket.count,
      })),
    ),
  };
}

/* ------------------------------------------------------------------ */
/* Attendance                                                          */
/* ------------------------------------------------------------------ */

export interface AttendanceDay {
  label: string;
  present: number;
  absent: number;
  leave: number;
  hours: number;
}

export interface AttendanceAnalytics {
  records: number;
  totalMinutes: number;
  averageMinutes: number;
  lateArrivals: number;
  statusCounts: CategoryPoint[];
  daily: AttendanceDay[];
  weekdays: ActiveDay[];
  punchMatrix: MatrixCell[];
  hourLabels: string[];
  weekdayLabels: string[];
}

const HOUR_START = 8;
const HOUR_END = 20;

export function aggregateAttendance(
  records: AttendanceRecord[],
  policy?: { shift_start?: string; grace_minutes?: number },
): AttendanceAnalytics {
  const [shiftHour, shiftMinute] = (policy?.shift_start ?? "09:30").split(":").map(Number);
  const grace = policy?.grace_minutes ?? 10;
  const lateAfter = shiftHour * 60 + shiftMinute + grace;

  const byDay = new Map<string, AttendanceDay>();
  const byWeekday = new Map<string, number>();
  const punch = new Map<string, number>();
  const status = new Map<string, number>();
  let totalMinutes = 0;
  let lateArrivals = 0;

  for (const record of records) {
    const day = byDay.get(record.work_date) ?? {
      label: record.work_date.slice(5),
      present: 0,
      absent: 0,
      leave: 0,
      hours: 0,
    };
    if (record.status === "absent") day.absent += 1;
    else if (record.status === "on_leave") day.leave += 1;
    else day.present += 1;
    day.hours += (record.worked_minutes ?? 0) / 60;
    byDay.set(record.work_date, day);

    const weekday = WEEKDAYS[isoWeekday(record.work_date)];
    byWeekday.set(weekday, (byWeekday.get(weekday) ?? 0) + 1);
    status.set(humanize(record.status), (status.get(humanize(record.status)) ?? 0) + 1);
    totalMinutes += record.worked_minutes ?? 0;

    if (record.check_in_at) {
      const checkIn = new Date(record.check_in_at);
      const minutes = checkIn.getHours() * 60 + checkIn.getMinutes();
      if (minutes > lateAfter) lateArrivals += 1;
      const hour = Math.min(HOUR_END - 1, Math.max(HOUR_START, checkIn.getHours()));
      const cell = `${weekday}|${hour}`;
      punch.set(cell, (punch.get(cell) ?? 0) + 1);
    }
  }

  const hourLabels = Array.from({ length: HOUR_END - HOUR_START }, (_, index) =>
    `${HOUR_START + index}`.padStart(2, "0"),
  );

  return {
    records: records.length,
    totalMinutes,
    averageMinutes: records.length === 0 ? 0 : totalMinutes / records.length,
    lateArrivals,
    statusCounts: sortByValue([...status.entries()].map(([label, value]) => ({ label, value }))),
    daily: [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, day]) => day),
    weekdays: WEEKDAYS.map((label) => ({ label, value: byWeekday.get(label) ?? 0 })),
    punchMatrix: WEEKDAYS.flatMap((weekday) =>
      hourLabels.map((hour) => ({
        x: hour,
        y: weekday,
        value: punch.get(`${weekday}|${hour}`) ?? 0,
      })),
    ),
    hourLabels,
    weekdayLabels: WEEKDAYS,
  };
}

/* ------------------------------------------------------------------ */
/* Recruitment                                                         */
/* ------------------------------------------------------------------ */

export interface RecruitmentAnalytics {
  totalApplications: number;
  openRequisitions: number;
  openPositions: number;
  hired: number;
  rejected: number;
  conversion: number;
  stageBars: StagePoint[];
  funnel: StagePoint[];
  monthly: Array<{ label: string; applications: number }>;
}

export function aggregateRecruitment(
  stages: StageRow[],
  applications: ApplicationRow[],
  requisitions: RequisitionRow[],
  now = new Date(),
): RecruitmentAnalytics {
  const ordered = [...stages].sort((a, b) => a.position - b.position);
  const info = new Map(ordered.map((stage) => [stage.key, stage]));
  const positionOf = (key: string) => info.get(key)?.position ?? 0;
  const counts = new Map<string, number>();
  for (const application of applications) {
    counts.set(application.stage, (counts.get(application.stage) ?? 0) + 1);
  }

  const hiredStage = ordered.find((stage) => stage.kind === "hired");
  const rejectedStage = ordered.find((stage) => stage.kind === "rejected");
  const hired = hiredStage ? (counts.get(hiredStage.key) ?? 0) : 0;
  const rejected = rejectedStage ? (counts.get(rejectedStage.key) ?? 0) : 0;

  const pipeline = ordered.filter((stage) => stage.kind === "pipeline");

  const months = lastMonthKeys(12, now);
  return {
    totalApplications: applications.length,
    openRequisitions: requisitions.filter((requisition) => requisition.status === "open").length,
    openPositions: requisitions
      .filter((requisition) => requisition.status === "open")
      .reduce((total, requisition) => total + requisition.openings, 0),
    hired,
    rejected,
    conversion: applications.length === 0 ? 0 : (hired / applications.length) * 100,
    stageBars: ordered
      .filter((stage) => stage.kind !== "rejected")
      .map((stage) => ({ id: stage.key, label: stage.label, value: counts.get(stage.key) ?? 0 })),
    funnel: pipeline.map((stage) => ({
      id: stage.key,
      label: stage.label,
      value: applications.filter((application) => {
        const kind = info.get(application.stage)?.kind;
        return (
          (kind === "pipeline" || kind === "hired") &&
          positionOf(application.stage) >= stage.position
        );
      }).length,
    })),
    monthly: months.map((key) => ({
      label: monthShortLabel(key),
      applications: applications.filter((application) => monthKey(application.created_at) === key).length,
    })),
  };
}

/* ------------------------------------------------------------------ */
/* Leave                                                               */
/* ------------------------------------------------------------------ */

export interface LeaveAnalytics {
  total: number;
  approved: number;
  pending: number;
  rejected: number;
  cancelled: number;
  byStatus: CategoryPoint[];
  byType: CategoryPoint[];
  monthly: Array<{ label: string; approved: number; pending: number; rejected: number }>;
  utilization: { used: number; remaining: number; percent: number };
  departmentDays: CategoryPoint[];
}

export function aggregateLeave(
  applications: LeaveApplication[],
  types: LeaveType[],
  balances: LeaveBalance[],
  employees: Employee[],
  departments: Department[],
  now = new Date(),
): LeaveAnalytics {
  const typeName = new Map(types.map((type) => [type.id, type.name]));
  const departmentName = new Map(departments.map((department) => [department.id, department.name]));
  const employeeDepartment = new Map(employees.map((employee) => [employee.id, employee.department_id]));
  const count = (status: LeaveApplication["status"]) =>
    applications.filter((application) => application.status === status).length;

  const approvedDays = applications
    .filter((application) => application.status === "approved")
    .reduce((total, application) => total + Number(application.days), 0);
  const remaining = balances.reduce((total, balance) => total + Number(balance.balance_days), 0);
  const used = approvedDays;

  const typeDays = new Map<string, number>();
  for (const application of applications) {
    if (application.status === "cancelled") continue;
    const label = typeName.get(application.leave_type_id) ?? "Leave";
    typeDays.set(label, (typeDays.get(label) ?? 0) + Number(application.days));
  }

  const departmentDays = new Map<string, number>();
  for (const application of applications) {
    if (application.status !== "approved") continue;
    const departmentId = employeeDepartment.get(application.employee_id);
    const label = departmentId ? (departmentName.get(departmentId) ?? "Unknown department") : "Unassigned";
    departmentDays.set(label, (departmentDays.get(label) ?? 0) + Number(application.days));
  }

  const months = lastMonthKeys(12, now);
  return {
    total: applications.length,
    approved: count("approved"),
    pending: count("pending"),
    rejected: count("rejected"),
    cancelled: count("cancelled"),
    byStatus: sortByValue([
      { label: "Approved", value: count("approved") },
      { label: "Pending", value: count("pending") },
      { label: "Rejected", value: count("rejected") },
      { label: "Cancelled", value: count("cancelled") },
    ]),
    byType: sortByValue([...typeDays.entries()].map(([label, value]) => ({ label, value }))),
    monthly: months.map((key) => ({
      label: monthShortLabel(key),
      approved: applications
        .filter((a) => a.status === "approved" && monthKey(a.start_date) === key)
        .reduce((total, a) => total + Number(a.days), 0),
      pending: applications
        .filter((a) => a.status === "pending" && monthKey(a.start_date) === key)
        .reduce((total, a) => total + Number(a.days), 0),
      rejected: applications
        .filter((a) => a.status === "rejected" && monthKey(a.start_date) === key)
        .reduce((total, a) => total + Number(a.days), 0),
    })),
    utilization: {
      used,
      remaining,
      percent: used + remaining === 0 ? 0 : (used / (used + remaining)) * 100,
    },
    departmentDays: sortByValue(
      [...departmentDays.entries()].map(([label, value]) => ({ label, value })),
    ),
  };
}

/* ------------------------------------------------------------------ */
/* Payroll                                                             */
/* ------------------------------------------------------------------ */

export interface PayrollAnalytics {
  monthly: Array<{ key: string; label: string; gross: number; deductions: number; net: number }>;
  totalNet: number;
  latestNet: number;
  growth: number | null;
  runStatuses: CategoryPoint[];
  currency: string;
  payslipCount: number;
  departmentNet: CategoryPoint[];
}

export function aggregatePayroll(
  runs: PayrollRunRow[],
  payslips: PayslipRow[],
  employees: Employee[],
  departments: Department[],
): PayrollAnalytics {
  const departmentName = new Map(departments.map((department) => [department.id, department.name]));
  const employeeDepartment = new Map(employees.map((employee) => [employee.id, employee.department_id]));

  const periods = new Map<string, { gross: number; deductions: number; net: number }>();
  for (const payslip of payslips) {
    const key = `${payslip.period_year}-${String(payslip.period_month).padStart(2, "0")}`;
    const row = periods.get(key) ?? { gross: 0, deductions: 0, net: 0 };
    row.gross += Number(payslip.gross);
    row.deductions += Number(payslip.deductions);
    row.net += Number(payslip.net);
    periods.set(key, row);
  }
  const monthly = [...periods.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-12)
    .map(([key, row]) => ({ key, label: monthShortLabel(key), ...row }));

  const latest = monthly[monthly.length - 1]?.net ?? 0;
  const previous = monthly[monthly.length - 2]?.net ?? 0;
  const runStatus = new Map<string, number>();
  for (const run of runs) runStatus.set(humanize(run.status), (runStatus.get(humanize(run.status)) ?? 0) + 1);

  const currencyCount = new Map<string, number>();
  for (const payslip of payslips) {
    currencyCount.set(payslip.currency, (currencyCount.get(payslip.currency) ?? 0) + 1);
  }
  const currency =
    [...currencyCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "INR";

  const byDepartment = new Map<string, number>();
  for (const payslip of payslips) {
    const departmentId = employeeDepartment.get(payslip.employee_id);
    const label = departmentId ? (departmentName.get(departmentId) ?? "Unknown department") : "Unassigned";
    byDepartment.set(label, (byDepartment.get(label) ?? 0) + Number(payslip.net));
  }

  return {
    monthly,
    totalNet: monthly.reduce((total, row) => total + row.net, 0),
    latestNet: latest,
    growth: previous === 0 ? null : ((latest - previous) / previous) * 100,
    runStatuses: sortByValue([...runStatus.entries()].map(([label, value]) => ({ label, value }))),
    currency,
    payslipCount: payslips.length,
    departmentNet: sortByValue(
      [...byDepartment.entries()].map(([label, value]) => ({ label, value })),
    ),
  };
}

/* ------------------------------------------------------------------ */
/* Performance                                                         */
/* ------------------------------------------------------------------ */

export interface PerformanceAnalytics {
  reviews: number;
  completed: number;
  pending: number;
  selfSubmitted: number;
  reviewCompletion: number;
  averageRating: number | null;
  ratingBuckets: CategoryPoint[];
  goals: number;
  goalCompletion: number;
  goalsAchieved: number;
  goalsActive: number;
  cyclesActive: number;
  score: number;
  metrics: PerformanceMetric[];
  radar: Array<Record<string, string | number>>;
}

export function aggregatePerformance(
  reviews: ReviewRow[],
  goals: GoalRow[],
  cycles: PerformanceCycleRow[],
): PerformanceAnalytics {
  const completed = reviews.filter((review) => review.status === "completed").length;
  const selfSubmitted = reviews.filter((review) => review.status === "self_submitted").length;
  const pending = reviews.filter((review) => review.status === "pending").length;
  const ratings = reviews
    .map((review) => (review.rating === null ? null : Number(review.rating)))
    .filter((rating): rating is number => rating !== null && Number.isFinite(rating));
  const averageRating = ratings.length === 0 ? null : ratings.reduce((a, b) => a + b, 0) / ratings.length;
  const reviewCompletion = reviews.length === 0 ? 0 : (completed / reviews.length) * 100;
  const goalCompletion =
    goals.length === 0
      ? 0
      : goals.reduce((total, goal) => total + Number(goal.progress), 0) / goals.length;

  const ratingBuckets = [1, 2, 3, 4, 5].map((bucket) => ({
    label: `${bucket} star${bucket === 1 ? "" : "s"}`,
    value: ratings.filter((rating) => Math.round(rating) === bucket).length,
  }));

  const parts: Array<{ weight: number; value: number }> = [
    { weight: 0.4, value: goalCompletion },
    { weight: 0.3, value: reviewCompletion },
  ];
  if (averageRating !== null) parts.push({ weight: 0.3, value: (averageRating / 5) * 100 });
  const weightTotal = parts.reduce((total, part) => total + part.weight, 0);
  const score = Math.round(parts.reduce((total, part) => total + part.weight * part.value, 0) / weightTotal);

  const metrics: PerformanceMetric[] = [
    {
      key: "goals",
      label: "Goal completion",
      value: Math.round(goalCompletion),
      target: 100,
      unit: "%",
      description: `${goals.length} goals in scope`,
    },
    {
      key: "reviews",
      label: "Review completion",
      value: Math.round(reviewCompletion),
      target: 100,
      unit: "%",
      description: `${completed} of ${reviews.length} reviews completed`,
    },
    {
      key: "rating",
      label: "Average rating",
      value: averageRating === null ? 0 : Math.round(averageRating * 10) / 10,
      target: 5,
      unit: "/5",
      description: averageRating === null ? "No ratings yet" : `${ratings.length} rated reviews`,
    },
    {
      key: "self",
      label: "Self assessments",
      value: selfSubmitted,
      target: Math.max(reviews.length, 1),
      description: "Submitted, awaiting manager review",
    },
  ];

  return {
    reviews: reviews.length,
    completed,
    pending,
    selfSubmitted,
    reviewCompletion,
    averageRating,
    ratingBuckets,
    goals: goals.length,
    goalCompletion,
    goalsAchieved: goals.filter((goal) => goal.status === "achieved").length,
    goalsActive: goals.filter((goal) => goal.status === "active").length,
    cyclesActive: cycles.filter((cycle) => cycle.status === "active" || cycle.status === "review").length,
    score,
    metrics,
    radar: [
      { dimension: "Goals", score: Math.round(goalCompletion) },
      { dimension: "Reviews", score: Math.round(reviewCompletion) },
      { dimension: "Rating", score: Math.round(((averageRating ?? 0) / 5) * 100) },
      { dimension: "Self review", score: Math.round(reviews.length === 0 ? 0 : (selfSubmitted / reviews.length) * 100) },
      { dimension: "Achieved", score: Math.round(goals.length === 0 ? 0 : (goals.filter((g) => g.status === "achieved").length / goals.length) * 100) },
    ],
  };
}
