import assert from "node:assert/strict";
import { test } from "node:test";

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
} from "@workspace/shared/types";

import {
  aggregateAttendance,
  aggregateLeave,
  aggregatePayroll,
  aggregatePerformance,
  aggregateRecruitment,
  aggregateWorkforce,
  lastMonthKeys,
} from "./aggregate.ts";

const NOW = new Date(2026, 11, 9); // 2026-12-09 local

const employee = (overrides: Partial<Employee> & { id: string }): Employee => ({
  tenant_id: "tenant",
  user_id: null,
  employee_number: overrides.id,
  first_name: "Ada",
  middle_name: null,
  last_name: "Lovelace",
  date_of_birth: null,
  joining_date: "2025-01-01",
  employment_type: "full_time",
  status: "active",
  designation: "Engineer",
  company_id: "company",
  department_id: null,
  manager_id: null,
  created_at: "2025-01-01T00:00:00Z",
  ...overrides,
});

const department = (id: string, name: string): Department => ({
  id,
  company_id: "company",
  parent_id: null,
  name,
  code: id,
  effective_from: "2025-01-01",
  created_at: "2025-01-01T00:00:00Z",
});

const attendance = (overrides: Partial<AttendanceRecord> & { id: string; work_date: string }): AttendanceRecord => ({
  employee_id: "employee-1",
  check_in_at: null,
  check_out_at: null,
  status: "present",
  source: "web",
  worked_minutes: null,
  notes: null,
  created_at: `${overrides.work_date}T00:00:00Z`,
  updated_at: `${overrides.work_date}T00:00:00Z`,
  ...overrides,
});

const leaveType = (id: string, name: string): LeaveType => ({
  id,
  code: id,
  name,
  accrual_per_year: "12",
  requires_approval: true,
});

const leave = (overrides: Partial<LeaveApplication> & { id: string }): LeaveApplication => ({
  tenant_id: "tenant",
  employee_id: "employee-1",
  leave_type_id: "type-annual",
  start_date: "2026-01-05",
  end_date: "2026-01-06",
  days: "2",
  reason: "Trip",
  status: "approved",
  requested_by: "user-1",
  decided_by: null,
  decided_at: null,
  created_at: "2026-01-01T00:00:00Z",
  ...overrides,
});

const balance = (id: string, days: string): LeaveBalance => ({
  id,
  employee_id: "employee-1",
  leave_type_id: "type-annual",
  year: 2026,
  balance_days: days,
});

const payslip = (overrides: Partial<PayslipRow> & { id: string }): PayslipRow => ({
  run_id: "run-1",
  employee_id: "employee-1",
  period_year: 2026,
  period_month: 1,
  gross: "100000",
  deductions: "20000",
  net: "80000",
  currency: "INR",
  generated_at: "2026-01-31T00:00:00Z",
  ...overrides,
});

const payrollRun = (overrides: Partial<PayrollRunRow> & { id: string }): PayrollRunRow => ({
  year: 2026,
  month: 1,
  status: "finalized",
  totals_earnings: "100000",
  totals_deductions: "20000",
  totals_net: "80000",
  processed_at: null,
  approved_at: null,
  finalized_at: null,
  ...overrides,
});

const stage = (key: string, label: string, position: number, kind: StageRow["kind"]): StageRow => ({
  key,
  label,
  position,
  kind,
});

const application = (id: string, stageKey: string, createdAt = "2026-11-01T00:00:00Z"): ApplicationRow => ({
  id,
  requisition_id: "req-1",
  candidate_id: `candidate-${id}`,
  stage: stageKey,
  created_at: createdAt,
});

const requisition = (overrides: Partial<RequisitionRow> & { id: string }): RequisitionRow => ({
  company_id: "company",
  department_id: null,
  title: "Engineer",
  description: "",
  employment_type: "full_time",
  openings: 2,
  status: "open",
  created_at: "2026-01-01T00:00:00Z",
  ...overrides,
});

const review = (overrides: Partial<ReviewRow> & { id: string }): ReviewRow => ({
  cycle_id: "cycle-1",
  employee_id: "employee-1",
  reviewer_id: null,
  self_assessment: null,
  manager_assessment: null,
  rating: null,
  status: "pending",
  created_at: "2026-01-01T00:00:00Z",
  ...overrides,
});

const goal = (overrides: Partial<GoalRow> & { id: string }): GoalRow => ({
  cycle_id: "cycle-1",
  employee_id: "employee-1",
  title: "Ship",
  description: "",
  category: "delivery",
  weight: "50",
  progress: "50",
  status: "active",
  created_at: "2026-01-01T00:00:00Z",
  ...overrides,
});

const cycle = (id: string, status: PerformanceCycleRow["status"]): PerformanceCycleRow => ({
  id,
  name: "H1",
  period_start: "2026-01-01",
  period_end: "2026-06-30",
  status,
  created_at: "2026-01-01T00:00:00Z",
});

/* ------------------------------------------------------------------ */

test("lastMonthKeys returns ordered YYYY-MM keys ending at now", () => {
  assert.deepEqual(lastMonthKeys(3, NOW), ["2026-10", "2026-11", "2026-12"]);
});

test("aggregateWorkforce counts statuses, departments and monthly growth", () => {
  const employees = [
    employee({ id: "e1", status: "active", department_id: "d1", joining_date: "2026-11-15" }),
    employee({ id: "e2", status: "active", department_id: "d1", joining_date: "2025-02-01" }),
    employee({ id: "e3", status: "probation", department_id: "d2", joining_date: "2026-12-01" }),
    employee({ id: "e4", status: "terminated", joining_date: "2024-01-01" }),
    employee({ id: "e5", status: "suspended", joining_date: "2026-11-30" }),
  ];
  const result = aggregateWorkforce(employees, [department("d1", "Engineering"), department("d2", "Design")], NOW);

  assert.equal(result.total, 5);
  assert.equal(result.active, 2);
  assert.equal(result.probation, 1);
  assert.equal(result.terminated, 1);
  assert.equal(result.suspended, 1);
  assert.equal(result.activeRate, 40);
  assert.equal(result.newJoiners, 3);
  assert.deepEqual(result.departments, [
    { label: "Engineering", value: 2 },
    { label: "Unassigned", value: 2 },
    { label: "Design", value: 1 },
  ]);
  assert.equal(result.growth.at(-1)?.headcount, 5);
  assert.equal(result.growth.at(-1)?.joiners, 1);
});

test("aggregateWorkforce handles an empty dataset", () => {
  const result = aggregateWorkforce([], [], NOW);
  assert.equal(result.total, 0);
  assert.equal(result.activeRate, 0);
  assert.deepEqual(result.departments, []);
});

test("aggregateAttendance totals minutes, statuses, weekdays and late arrivals", () => {
  const records = [
    attendance({
      id: "a1",
      work_date: "2026-12-01",
      status: "present",
      worked_minutes: 480,
      check_in_at: new Date(2026, 11, 1, 9, 0).toISOString(),
      check_out_at: new Date(2026, 11, 1, 17, 0).toISOString(),
    }),
    attendance({
      id: "a2",
      work_date: "2026-12-02",
      status: "present",
      worked_minutes: 420,
      check_in_at: new Date(2026, 11, 2, 10, 0).toISOString(),
    }),
    attendance({ id: "a3", work_date: "2026-12-03", status: "absent" }),
    attendance({ id: "a4", work_date: "2026-12-04", status: "on_leave", worked_minutes: 0 }),
  ];
  const result = aggregateAttendance(records, { shift_start: "09:30", grace_minutes: 10 });

  assert.equal(result.records, 4);
  assert.equal(result.totalMinutes, 900);
  assert.equal(result.averageMinutes, 225);
  assert.equal(result.lateArrivals, 1);
  assert.deepEqual(result.statusCounts.find((row) => row.label === "present"), {
    label: "present",
    value: 2,
  });
  assert.deepEqual(result.weekdays[1], { label: "Tue", value: 1 });
  assert.deepEqual(result.weekdays[2], { label: "Wed", value: 1 });
  assert.deepEqual(result.weekdays[5], { label: "Sat", value: 0 });
  const hour10 = result.punchMatrix.find((cell) => cell.y === "Wed" && cell.x === "10");
  assert.equal(hour10?.value, 1);
});

test("aggregateRecruitment builds a cumulative pipeline funnel", () => {
  const stages = [
    stage("applied", "Applied", 1, "pipeline"),
    stage("screen", "Screened", 2, "pipeline"),
    stage("interview", "Interview", 3, "pipeline"),
    stage("hired", "Hired", 4, "hired"),
    stage("rejected", "Rejected", 5, "rejected"),
  ];
  const applications = [
    application("1", "applied"),
    application("2", "screen"),
    application("3", "interview"),
    application("4", "hired", "2026-12-01T00:00:00Z"),
    application("5", "rejected"),
  ];
  const result = aggregateRecruitment(
    stages,
    applications,
    [requisition({ id: "r1", openings: 3 }), requisition({ id: "r2", status: "closed" })],
    NOW,
  );

  assert.equal(result.totalApplications, 5);
  assert.equal(result.openRequisitions, 1);
  assert.equal(result.openPositions, 3);
  assert.equal(result.hired, 1);
  assert.equal(result.rejected, 1);
  assert.equal(result.conversion, 20);
  assert.deepEqual(
    result.funnel.map((point) => point.value),
    [4, 3, 2],
  );
  assert.equal(result.monthly.at(-1)?.applications, 1);
});

test("aggregateLeave computes utilization, type days and department days", () => {
  const applications = [
    leave({ id: "l1", days: "2", status: "approved", leave_type_id: "type-annual" }),
    leave({ id: "l2", days: "3", status: "approved", leave_type_id: "type-sick" }),
    leave({ id: "l3", days: "1", status: "pending", leave_type_id: "type-annual" }),
    leave({ id: "l4", days: "4", status: "rejected", leave_type_id: "type-annual" }),
    leave({ id: "l5", days: "9", status: "cancelled", leave_type_id: "type-annual" }),
  ];
  const result = aggregateLeave(
    applications,
    [leaveType("type-annual", "Annual"), leaveType("type-sick", "Sick")],
    [balance("b1", "5"), balance("b2", "5")],
    [employee({ id: "employee-1", department_id: "d1" })],
    [department("d1", "Engineering")],
    NOW,
  );

  assert.equal(result.total, 5);
  assert.equal(result.approved, 2);
  assert.equal(result.pending, 1);
  assert.equal(result.rejected, 1);
  assert.equal(result.cancelled, 1);
  assert.equal(result.utilization.used, 5);
  assert.equal(result.utilization.remaining, 10);
  assert.equal(Math.round(result.utilization.percent), 33);
  assert.deepEqual(result.byType, [
    { label: "Annual", value: 7 },
    { label: "Sick", value: 3 },
  ]);
  assert.deepEqual(result.departmentDays, [{ label: "Engineering", value: 5 }]);
});

test("aggregatePayroll sums payslips per period and computes growth", () => {
  const payslips = [
    payslip({ id: "p1", period_month: 1, gross: "100", deductions: "10", net: "90" }),
    payslip({ id: "p2", period_month: 1, gross: "200", deductions: "20", net: "180" }),
    payslip({ id: "p3", period_month: 2, gross: "300", deductions: "30", net: "270", currency: "USD" }),
  ];
  const runs = [payrollRun({ id: "r1" }), payrollRun({ id: "r2", status: "draft" })];
  const result = aggregatePayroll(
    runs,
    payslips,
    [employee({ id: "employee-1", department_id: "d1" })],
    [department("d1", "Engineering")],
  );

  assert.equal(result.monthly.length, 2);
  assert.equal(result.monthly[0].net, 270);
  assert.equal(result.monthly[1].net, 270);
  assert.equal(result.latestNet, 270);
  assert.equal(result.growth, 0);
  assert.equal(result.currency, "INR");
  assert.equal(result.payslipCount, 3);
  assert.deepEqual(result.departmentNet, [{ label: "Engineering", value: 540 }]);
  assert.equal(result.runStatuses.length, 2);
});

test("aggregatePerformance derives completion, ratings and a bounded score", () => {
  const reviews = [
    review({ id: "r1", status: "completed", rating: "4" }),
    review({ id: "r2", status: "completed", rating: "5" }),
    review({ id: "r3", status: "self_submitted" }),
    review({ id: "r4", status: "pending" }),
  ];
  const goals = [
    goal({ id: "g1", progress: "100", status: "achieved" }),
    goal({ id: "g2", progress: "50", status: "active" }),
  ];
  const result = aggregatePerformance(reviews, goals, [cycle("c1", "active")]);

  assert.equal(result.reviews, 4);
  assert.equal(result.completed, 2);
  assert.equal(result.selfSubmitted, 1);
  assert.equal(result.pending, 1);
  assert.equal(result.reviewCompletion, 50);
  assert.equal(result.averageRating, 4.5);
  assert.equal(result.goalCompletion, 75);
  assert.equal(result.goalsAchieved, 1);
  assert.equal(result.cyclesActive, 1);
  assert.equal(result.ratingBuckets.find((bucket) => bucket.label === "4 stars")?.value, 1);
  assert.ok(result.score >= 0 && result.score <= 100);
  assert.equal(result.metrics.length, 4);
});

test("aggregatePerformance survives empty inputs", () => {
  const result = aggregatePerformance([], [], []);
  assert.equal(result.averageRating, null);
  assert.equal(result.reviewCompletion, 0);
  assert.equal(result.goalCompletion, 0);
  assert.equal(result.score, 0);
  assert.equal(result.radar.length, 5);
});
