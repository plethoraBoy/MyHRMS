export interface SessionUser {
  userId: string;
  tenantId: string;
  /** Workspace slug; the platform operator's tenant is "platform". */
  tenantSlug?: string;
  email: string;
  fullName: string;
  roles: string[];
  permissions: string[];
}

export interface Employee {
  id: string;
  tenant_id: string;
  user_id: string | null;
  employee_number: string;
  first_name: string;
  middle_name: string | null;
  last_name: string;
  date_of_birth: string | null;
  joining_date: string;
  employment_type: string;
  status: "active" | "probation" | "suspended" | "terminated";
  designation: string;
  company_id: string;
  department_id: string | null;
  manager_id: string | null;
  created_at: string;
}

export interface Company {
  id: string;
  name: string;
  country_code: string;
  created_at: string;
}

export interface Department {
  id: string;
  company_id: string;
  parent_id: string | null;
  name: string;
  code: string;
  effective_from: string;
  created_at: string;
}

export interface LeaveType {
  id: string;
  code: string;
  name: string;
  accrual_per_year: string;
  requires_approval: boolean;
}

export interface LeaveBalance {
  id: string;
  employee_id: string;
  leave_type_id: string;
  year: number;
  balance_days: string;
}

export interface LeaveApplication {
  id: string;
  tenant_id: string;
  employee_id: string;
  leave_type_id: string;
  start_date: string;
  end_date: string;
  days: string;
  reason: string;
  status: "pending" | "approved" | "rejected" | "cancelled";
  requested_by: string;
  decided_by: string | null;
  decided_at: string | null;
  created_at: string;
}

export interface AuditEntry {
  entityId: string;
  action: string;
  entityType: string;
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  category: string;
  title: string;
  body: string;
  entity_type: string | null;
  entity_id: string | null;
  read_at: string | null;
  created_at: string;
}

export interface AttendanceRecord {
  id: string;
  employee_id: string;
  work_date: string;
  check_in_at: string | null;
  check_out_at: string | null;
  status: "present" | "absent" | "on_leave" | "wfh" | "holiday" | "half_day";
  source: "web" | "manual" | "device";
  worked_minutes: number | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface AttendanceCorrection {
  id: string;
  attendance_id: string;
  employee_id: string;
  requested_in: string | null;
  requested_out: string | null;
  reason: string;
  status: "pending" | "approved" | "rejected" | "cancelled";
  requested_by: string;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  created_at: string;
}

export interface AttendanceSummary {
  month: string;
  records: AttendanceRecord[];
  totals: {
    worked_minutes: number;
    present_days: number;
    half_days: number;
    absent_days: number;
  };
}

export interface PayrollRunRow {
  id: string;
  year: number;
  month: number;
  status: "draft" | "processed" | "approved" | "finalized" | "reversed";
  totals_earnings: string;
  totals_deductions: string;
  totals_net: string;
  processed_at: string | null;
  approved_at: string | null;
  finalized_at: string | null;
}

export interface PayslipRow {
  id: string;
  run_id: string;
  employee_id: string;
  period_year: number;
  period_month: number;
  gross: string;
  deductions: string;
  net: string;
  currency: string;
  generated_at: string;
}

export interface SalaryComponentRow {
  id: string;
  code: string;
  name: string;
  kind: "earning" | "deduction";
  calc_type: "fixed" | "percent_of_basic";
  amount: string | null;
  percent: string | null;
  taxable: boolean;
  effective_from: string;
  effective_to: string | null;
  is_active: boolean;
}

export interface EmployeeSalaryRow {
  id: string;
  employee_id: string;
  basic_amount: string;
  currency: string;
  effective_from: string;
  effective_to: string | null;
}

export interface StageRow {
  key: string;
  label: string;
  position: number;
  kind: "pipeline" | "hired" | "rejected";
}

export interface RequisitionRow {
  id: string;
  company_id: string;
  department_id: string | null;
  title: string;
  description: string;
  employment_type: string;
  openings: number;
  status: "draft" | "open" | "on_hold" | "closed";
  created_at: string;
}

export interface CandidateRow {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string | null;
  source: string;
  created_at: string;
}

export interface ApplicationRow {
  id: string;
  requisition_id: string;
  candidate_id: string;
  stage: string;
  created_at: string;
}

export interface InterviewRow {
  id: string;
  application_id: string;
  scheduled_at: string;
  mode: "video" | "phone" | "onsite";
  interviewer_id: string | null;
  feedback: string | null;
  rating: number | null;
  outcome: "pending" | "pass" | "fail";
}

export interface OfferRow {
  id: string;
  application_id: string;
  position_title: string;
  salary_amount: string;
  currency: string;
  status: "draft" | "pending_approval" | "approved" | "rejected" | "sent" | "accepted" | "declined";
  created_at: string;
}

export interface PerformanceCycleRow {
  id: string;
  name: string;
  period_start: string;
  period_end: string;
  status: "draft" | "active" | "review" | "calibration" | "closed";
  created_at: string;
}

export interface GoalRow {
  id: string;
  cycle_id: string | null;
  employee_id: string;
  title: string;
  description: string;
  category: string;
  weight: string;
  progress: string;
  status: "draft" | "active" | "achieved" | "missed";
  created_at: string;
}

export interface ReviewRow {
  id: string;
  cycle_id: string;
  employee_id: string;
  reviewer_id: string | null;
  self_assessment: string | null;
  manager_assessment: string | null;
  rating: string | null;
  status: "pending" | "self_submitted" | "completed";
  created_at: string;
}

export interface CompetencyRow {
  id: string;
  name: string;
  description: string;
}

export interface ReviewFeedbackRow {
  id: string;
  review_id: string;
  author_id: string;
  kind: "self" | "manager" | "peer";
  comment: string;
  created_at: string;
}

export interface LearningCourseRow {
  id: string;
  program_id: string | null;
  title: string;
  description: string;
  category: string;
  duration_minutes: number;
  is_mandatory: boolean;
  is_active: boolean;
  created_at: string;
}

export interface LearningSessionRow {
  id: string;
  course_id: string;
  starts_at: string;
  ends_at: string;
  location: string;
  facilitator: string | null;
  capacity: number;
  enrolled_count: number;
}

export interface LearningEnrollmentRow {
  id: string;
  session_id: string;
  employee_id: string;
  status: "enrolled" | "attended" | "completed" | "cancelled" | "no_show";
  score: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface LearningCertificationRow {
  id: string;
  employee_id: string;
  name: string;
  issuer: string;
  issued_on: string;
  expires_on: string | null;
  created_at: string;
  state: "valid" | "expiring_soon" | "expired" | "no_expiry";
}

export interface ExpenseCategoryRow {
  id: string;
  name: string;
  max_amount_per_item: string | null;
  is_active: boolean;
  created_at: string;
}

export interface ExpenseClaimRow {
  id: string;
  employee_id: string;
  title: string;
  currency: string;
  total_amount: string;
  status: "draft" | "submitted" | "approved" | "rejected" | "reimbursed" | "cancelled";
  submitted_at: string | null;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  reimbursed_at: string | null;
  created_at: string;
}

export interface ExpenseItemRow {
  id: string;
  category_id: string;
  expense_date: string;
  amount: string;
  description: string;
  receipt_url: string | null;
}

export interface ServiceDeskCategoryRow {
  id: string;
  name: string;
  description: string;
  is_active: boolean;
  created_at: string;
}

export interface ServiceDeskTicketRow {
  id: string;
  employee_id: string;
  category_id: string | null;
  subject: string;
  description: string;
  priority: "low" | "normal" | "high" | "urgent";
  status: "open" | "in_progress" | "resolved" | "closed" | "cancelled";
  assignee_user_id: string | null;
  resolved_at: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ServiceDeskCommentRow {
  id: string;
  author_user_id: string;
  body: string;
  is_internal: boolean;
  created_at: string;
}

export interface OnboardingTemplateRow {
  id: string;
  kind: "onboarding" | "offboarding";
  name: string;
  is_active: boolean;
  created_at: string;
  task_count: number;
}

export interface OnboardingCaseRow {
  id: string;
  employee_id: string;
  template_id: string | null;
  kind: "onboarding" | "offboarding";
  status: "pending" | "in_progress" | "completed" | "cancelled";
  start_date: string;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  total_tasks: number;
  done_tasks: number;
}

export interface OnboardingTaskRow {
  id: string;
  case_id: string;
  title: string;
  description: string;
  due_date: string | null;
  assignee_user_id: string | null;
  status: "pending" | "in_progress" | "done" | "skipped";
  is_required: boolean;
  position: number;
  completed_at: string | null;
  created_at: string;
}

export interface OnboardingCaseDetail {
  case: OnboardingCaseRow;
  tasks: OnboardingTaskRow[];
}

export interface AccessUserRow {
  id: string;
  email: string;
  full_name: string;
  status: string;
  roles: string[];
  extra_permissions: string[];
}

export interface AccessRoleRow {
  name: string;
  permissions: string[];
  is_custom: boolean;
}

export interface AccessPermissionRow {
  code: string;
  description: string;
}

export interface Page<T> {
  data: T;
  meta?: { total?: number; page?: number; per_page?: number };
}

/** Server-side workforce aggregation from the employee service. */
export interface WorkforceAnalyticsResponse {
  total: number;
  new_joiners: number;
  by_status: Array<{ status: string; count: number }>;
  by_department: Array<{ department_id: string | null; count: number }>;
  monthly: Array<{ month: string; joiners: number; headcount: number }>;
}

export interface PlatformOrganization {
  id: string;
  name: string;
  slug: string;
  status: string;
  db_name: string | null;
  db_status: string | null;
  last_error: string | null;
  server_provider: string | null;
  server_host: string | null;
  server_port: number | null;
  server_status: string | null;
  created_at: string;
}

export interface ProvisioningJobRow {
  id: string;
  tenant_id: string;
  organisation: string;
  status: string;
  step: string;
  attempts: number;
  error: string | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
}

export interface DatabaseServerRow {
  tenant_id: string;
  organisation: string;
  provider: string;
  host: string;
  port: number;
  status: string;
  updated_at: string;
}

export interface PlatformAuditRow {
  id: number;
  actor_id: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface MigrationRunRow {
  id: string;
  tenant_id: string;
  organisation: string;
  status: string;
  from_version: number | null;
  to_version: number | null;
  error: string | null;
  created_at: string;
  finished_at: string | null;
}

export interface SubscriptionRow {
  tenant_id: string;
  organisation: string;
  plan: string;
  status: string;
  limits: Record<string, unknown>;
  updated_at: string;
}

export interface SessionRow {
  id: string;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
}

export interface InvoiceRow {
  id: string;
  tenant_id: string;
  organisation: string;
  plan: string;
  amount: string;
  currency: string;
  status: string;
  provider: string;
  reference: string | null;
  created_at: string;
}

export interface ProductModuleRow {
  code: string;
  name: string;
  description: string;
  version: string;
  enabled: boolean;
}

export interface TenantModuleAssignmentRow {
  tenant_id: string;
  organisation: string;
  module_code: string;
  enabled: boolean;
  limits: Record<string, unknown>;
  updated_at: string;
}

export interface SupportTicketRow {
  id: string;
  tenant_id: string | null;
  organisation: string | null;
  title: string;
  category: string;
  priority: string;
  status: string;
  assignee: string | null;
  sla_due_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SupportCommentRow {
  id: string;
  ticket_id: string;
  author: string;
  body: string;
  internal: boolean;
  attachment_url: string | null;
  created_at: string;
}

export interface AnnouncementRow {
  id: string;
  kind: string;
  title: string;
  body: string;
  starts_at: string | null;
  ends_at: string | null;
  created_at: string;
}

export interface ServiceHealthRow {
  service: string;
  port: number;
  url: string;
  status: string;
}

export interface PlatformSettingRow {
  key: string;
  value: string;
  updated_at: string;
}

export interface SupportAccessGrantRow {
  id: string;
  tenant_id: string;
  organisation: string;
  granted_to: string;
  scopes: string[];
  reason: string;
  expires_at: string;
  revoked_at: string | null;
  created_at: string;
}
