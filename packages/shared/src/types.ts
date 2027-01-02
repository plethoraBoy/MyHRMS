export interface SessionUser {
  userId: string;
  tenantId: string;
  /** Workspace slug; the platform operator's tenant is "platform". */
  tenantSlug?: string;
  email: string;
  fullName: string;
  roles: string[];
  permissions: string[];
  /** Settings > Account profile fields, filled from GET /auth/me and PATCH /auth/me. */
  jobTitle?: string;
  language?: string;
  timezone?: string;
  passwordChangedAt?: string | null;
}

/** GET/PATCH /auth/me as the backend serializes it (snake_case wire shape). */
export interface MeProfile {
  user_id: string;
  tenant_id: string;
  email: string;
  full_name: string;
  job_title: string | null;
  language: string | null;
  timezone: string | null;
  password_changed_at: string | null;
  roles: string[];
  permissions: string[];
}

export interface NotificationChannelPrefs {
  email: boolean;
  push: boolean;
  slack: boolean;
}

/** Settings > Notifications. Stored verbatim as JSON by the notification service. */
export interface NotificationPreferences {
  channels: Record<string, NotificationChannelPrefs>;
  digest: "off" | "daily" | "weekly";
  quiet_hours_enabled: boolean;
  quiet_hours_start: string;
  quiet_hours_end: string;
  desktop_notifications: boolean;
  notification_sound: string;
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
  timezone: string;
  locale: string;
  currency: string;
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
  half_day?: boolean;
  reason: string;
  status: "pending" | "approved" | "rejected" | "cancelled";
  requested_by: string;
  decided_by: string | null;
  decided_at: string | null;
  created_at: string;
}

export interface Holiday {
  id: string;
  holiday_date: string;
  name: string;
  country_code: string | null;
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
    overtime_minutes: number;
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

export interface StatutorySettingRow {
  id: string;
  country_code: string;
  key: string;
  value: string;
  effective_from: string;
  effective_to: string | null;
}

export interface StatutoryPreviewBreakdown {
  rules_version: string;
  gross: string;
  basic: string;
  epf: { wage_base: string; employee: string; employer: string; pension: string; provident_fund: string };
  esi: { applicable: boolean; employee: string; employer: string };
  professional_tax: string;
  tds: { monthly: string; annual_gross: string; annual_taxable_income: string; annual_tax: string; annual_cess: string };
  employee_deductions: string;
  employer_contributions: string;
  net_pay_preview: string;
  disclaimer: string;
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
  mfa_enabled: boolean;
  roles: string[];
  extra_permissions: string[];
}

export interface AccessRoleRow {
  name: string;
  permissions: string[];
  is_custom: boolean;
  label: string | null;
  user_count: number;
  color: string | null;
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
  lifecycle_state?: string;
  region?: string | null;
  timezone?: string;
  locale?: string;
  currency?: string;
  billing_contact_email?: string | null;
  plan?: string | null;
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
  trial_ends_at?: string | null;
  period_ends_at?: string | null;
  cancel_at_period_end?: boolean;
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

export interface AssetRow {
  id: string;
  asset_tag: string;
  name: string;
  category: string;
  serial_number: string | null;
  purchase_date: string | null;
  purchase_cost: string | null;
  currency: string;
  status: "available" | "assigned" | "maintenance" | "retired";
  condition: string;
  notes: string;
  assigned_employee_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface AssetAssignmentRow {
  id: string;
  asset_id: string;
  employee_id: string;
  notes: string;
  assigned_at: string;
  returned_at: string | null;
}

export interface PositionRow {
  id: string;
  company_id: string;
  department_id: string | null;
  title: string;
  level: string;
  headcount_planned: number;
  filled_count: number;
  annual_budget: string | null;
  currency: string;
  status: "active" | "frozen" | "closed";
  created_at: string;
  updated_at: string;
}

export interface ContractorRow {
  id: string;
  company_id: string;
  vendor_name: string;
  worker_name: string;
  role_title: string;
  manager_employee_id: string | null;
  start_date: string;
  end_date: string;
  daily_rate: string;
  currency: string;
  status: "active" | "ended" | "cancelled";
  created_at: string;
  updated_at: string;
}

export interface RecognitionRow {
  id: string;
  giver_employee_id: string;
  receiver_employee_id: string;
  category: string;
  message: string;
  points: number;
  created_at: string;
}

export interface EngagementSurveyRow {
  id: string;
  title: string;
  description: string;
  status: "draft" | "open" | "closed";
  opens_on: string | null;
  closes_on: string | null;
  created_at: string;
}

export interface EngagementResponseRow {
  id: string;
  survey_id: string;
  employee_id: string;
  score: number;
  comment: string;
  created_at: string;
}

export interface EmployeeSkillRow {
  id: string;
  employee_id: string;
  skill: string;
  proficiency: number;
  assessed_on: string;
  notes: string;
  created_at: string;
}

export interface SuccessionPlanRow {
  id: string;
  position_title: string;
  candidate_employee_id: string;
  readiness: "ready_now" | "ready_1_year" | "ready_2_years" | "development_needed";
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface BenefitPlanRow {
  id: string;
  name: string;
  plan_type: string;
  currency: string;
  monthly_employer_cost: string;
  monthly_employee_cost: string;
  is_active: boolean;
  created_at: string;
}

export interface BenefitEnrollmentRow {
  id: string;
  plan_id: string;
  employee_id: string;
  status: "active" | "cancelled";
  enrolled_on: string;
  ended_on: string | null;
  created_at: string;
}

export interface PoshCaseRow {
  id: string;
  case_ref: string;
  subject_employee_id: string | null;
  category: string;
  status: "received" | "inquiry" | "committee_review" | "resolved" | "closed";
  summary: string;
  outcome: string;
  received_on: string;
  target_close_on: string | null;
  created_at: string;
  updated_at: string;
}

export interface DocumentRow {
  id: string;
  name: string;
  category: string;
  mime_type: string;
  size_bytes: number;
  current_version: number;
  owner_employee_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface DocumentVersionRow {
  id: string;
  document_id: string;
  version: number;
  size_bytes: number;
  change_note: string;
  created_by_user_id: string;
  created_at: string;
}

export interface SignatureRequestRow {
  id: string;
  document_id: string;
  requested_from_user_id: string;
  requested_by_user_id: string;
  status: "pending" | "signed" | "declined";
  signature_text: string;
  signed_at: string | null;
  created_at: string;
}

export interface TravelRequestRow {
  id: string;
  employee_id: string;
  purpose: string;
  destination: string;
  travel_start: string;
  travel_end: string;
  estimated_cost: string;
  actual_cost: string | null;
  currency: string;
  status: "draft" | "submitted" | "approved" | "rejected" | "completed" | "cancelled";
  decision_note: string;
  created_at: string;
}

export interface DynamicFormRow {
  id: string;
  title: string;
  description: string;
  fields: Array<{ key: string; label?: string; type: string; required?: boolean; options?: string[] }>;
  is_active: boolean;
  created_at: string;
}

export interface FormSubmissionRow {
  id: string;
  form_id: string;
  submitted_by_user_id: string;
  data: Record<string, unknown>;
  created_at: string;
}

export interface SavedReportRow {
  id: string;
  name: string;
  preset: string;
  filters: Record<string, unknown>;
  created_at: string;
}

export interface DashboardRow {
  id: string;
  name: string;
  widgets: Array<{ preset: string; title?: string }>;
  created_at: string;
}

export interface WorkflowRow {
  id: string;
  name: string;
  subject_type: string;
  steps: Array<{ key?: string; label?: string; permission: string; sla_hours?: number; condition?: { field: string; equals: unknown } }>;
  is_active: boolean;
  version: number;
  is_published: boolean;
  created_at: string;
}

export interface WorkflowInstanceRow {
  id: string;
  workflow_id: string;
  subject_type: string;
  subject_id: string | null;
  subject_data: Record<string, unknown>;
  current_step: number;
  status: "running" | "completed" | "cancelled";
  due_at: string | null;
  overdue: boolean;
  created_at: string;
  updated_at: string;
}

export interface ReportResultRow {
  label: string;
  value: number;
}

export interface DocumentTemplateRow {
  id: string;
  name: string;
  category: string;
  body_template: string;
  created_at: string;
}

export interface CustomFieldDefinitionRow {
  id: string;
  field_key: string;
  label: string;
  field_type: string;
  options: string[];
  sort_order: number;
  is_active: boolean;
  created_at: string;
}

export interface CustomValueRow {
  field_key: string;
  label: string;
  field_type: string;
  value: string;
}

export interface NotificationTemplateRow {
  id: string;
  template_key: string;
  title: string;
  body: string;
  is_active: boolean;
  updated_at: string;
}

/* ========================================================================
   School Health types (My Work)
   ======================================================================== */

export interface Institution {
  id: string;
  tenant_id: string;
  name: string;
  code: string;
  status: "active" | "suspended" | "archived";
  address_line?: string | null;
  city?: string | null;
  state?: string | null;
  postal_code?: string | null;
  country_code?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  configuration: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}

export interface AcademicYear {
  id: string;
  tenant_id: string;
  institution_id: string;
  name: string;
  code: string;
  start_date: string;
  end_date: string;
  is_active: boolean;
  status: "planned" | "active" | "completed" | "archived";
  created_at: string;
  updated_at: string;
}

export interface SchoolClass {
  id: string;
  tenant_id: string;
  institution_id: string;
  name: string;
  code: string;
  level: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface Section {
  id: string;
  tenant_id: string;
  class_id: string;
  name: string;
  code: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface Student {
  id: string;
  tenant_id: string;
  student_id: string;
  first_name: string;
  middle_name: string | null;
  last_name: string;
  date_of_birth: string | null;
  gender: string | null;
  admission_date: string;
  status: "active" | "archived" | "graduated" | "withdrawn";
  institution_id: string | null;
  class_id: string | null;
  section_id: string | null;
  academic_year_id: string | null;
  guardian_primary_name: string | null;
  guardian_primary_phone: string | null;
  guardian_primary_email: string | null;
  medical_alerts: string | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}

export interface Guardian {
  id: string;
  tenant_id: string;
  student_id_ref: string;
  name: string;
  relationship: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  is_primary: boolean;
  can_pick_up: boolean;
  created_at: string;
  updated_at: string;
}

export interface Enrollment {
  id: string;
  tenant_id: string;
  student_id_ref: string;
  academic_year_id: string;
  class_id: string | null;
  section_id: string | null;
  enrolled_from: string;
  enrolled_to: string | null;
  status: string;
  created_at: string;
}

export interface ImportJob {
  id: string;
  tenant_id: string;
  file_name: string;
  status: string;
  total_rows: number;
  valid_rows: number;
  error_rows: number;
  created_by: string;
  created_at: string;
  completed_at: string | null;
}

export interface ImportRow {
  id: string;
  tenant_id: string;
  import_job_id: string;
  row_number: number;
  data: Record<string, unknown>;
  is_valid: boolean;
  errors: unknown[];
  student_id_ref: string | null;
  created_at: string;
}

export interface HealthCamp {
  id: string;
  tenant_id: string;
  institution_id: string;
  name: string;
  code: string;
  camp_date: string;
  start_time: string | null;
  end_time: string | null;
  location: string | null;
  status: "scheduled" | "in_progress" | "completed" | "cancelled";
  academic_year_id: string | null;
  class_id: string | null;
  section_id: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export interface CampParticipant {
  id: string;
  tenant_id: string;
  camp_id: string;
  student_id_ref: string;
  status: "registered" | "screened" | "absent" | "referred";
  screened_at: string | null;
  screened_by: string | null;
  created_at: string;
}

export interface AssessmentType {
  id: string;
  tenant_id: string;
  name: string;
  code: string;
  description: string | null;
  is_active: boolean;
  created_at: string;
}

export interface AssessmentTemplate {
  id: string;
  tenant_id: string;
  assessment_type_id: string;
  name: string;
  version: number;
  is_active: boolean;
  fields_schema: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface HealthAssessment {
  id: string;
  tenant_id: string;
  student_id_ref: string;
  template_id: string;
  template_version: number;
  assessment_date: string;
  assessor_id: string;
  assessor_name: string;
  status: "draft" | "submitted" | "published" | "amended";
  results: Record<string, unknown>;
  observations: string | null;
  referral: string | null;
  follow_up_required: boolean;
  follow_up_date: string | null;
  created_at: string;
  updated_at: string;
  published_at: string | null;
}

export interface StudentHealthRecord {
  id: string;
  tenant_id: string;
  student_id_ref: string;
  last_assessment_id: string | null;
  last_assessment_date: string | null;
  overall_status: string | null;
  height_cm: string | null;
  weight_kg: string | null;
  bmi: string | null;
  vision_status: string | null;
  dental_status: string | null;
  updated_at: string;
}

export interface OPCase {
  id: string;
  tenant_id: string;
  case_number: string;
  student_id_ref: string;
  institution_id: string | null;
  visit_date: string;
  visit_time: string | null;
  status: "open" | "in_treatment" | "referred" | "closed" | "cancelled";
  priority: "low" | "normal" | "urgent" | "emergency";
  complaint_id: string | null;
  symptoms: string | null;
  observations: string | null;
  diagnosis: string | null;
  treatment: string | null;
  medication_issued: boolean;
  referred_to: string | null;
  follow_up_date: string | null;
  closed_at: string | null;
  closed_by: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface ComplaintCategory {
  id: string;
  tenant_id: string;
  name: string;
  code: string;
  description: string | null;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface HealthFollowup {
  id: string;
  tenant_id: string;
  student_id_ref: string;
  op_case_id: string | null;
  assessment_id: string | null;
  follow_up_date: string;
  status: "pending" | "completed" | "overdue" | "cancelled";
  notes: string | null;
  created_by: string;
  created_at: string;
  completed_at: string | null;
}

export interface Medicine {
  id: string;
  tenant_id: string;
  category_id: string | null;
  name: string;
  generic_name: string | null;
  brand_name: string | null;
  strength: string | null;
  dosage_form: string | null;
  manufacturer: string | null;
  supplier: string | null;
  min_stock_threshold: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface MedicineCategory {
  id: string;
  tenant_id: string;
  name: string;
  code: string;
  description: string | null;
  is_active: boolean;
  created_at: string;
}

export interface MedicineBatch {
  id: string;
  tenant_id: string;
  medicine_id: string;
  batch_number: string;
  manufacturer: string | null;
  supplier: string | null;
  purchase_price: string;
  quantity: number;
  received_date: string;
  expiry_date: string;
  location_id: string | null;
  is_active: boolean;
  created_at: string;
}

export interface InventoryLocation {
  id: string;
  tenant_id: string;
  institution_id: string | null;
  name: string;
  code: string;
  description: string | null;
  is_active: boolean;
  created_at: string;
}

export interface StockBalance {
  id: string;
  tenant_id: string;
  medicine_id: string;
  location_id: string | null;
  quantity: number;
  reserved: number;
  updated_at: string;
}

export interface StockTransaction {
  id: string;
  tenant_id: string;
  medicine_id: string;
  batch_id: string | null;
  location_id: string | null;
  transaction_type: string;
  quantity: number;
  balance_after: number;
  reference_type: string | null;
  reference_id: string | null;
  performed_by: string;
  performed_at: string;
  notes: string | null;
}

export interface StockReceipt {
  id: string;
  tenant_id: string;
  medicine_id: string;
  batch_id: string | null;
  location_id: string | null;
  quantity: number;
  unit_price: string;
  received_by: string;
  received_at: string;
  invoice_ref: string | null;
  notes: string | null;
}

export interface StockIssue {
  id: string;
  tenant_id: string;
  medicine_id: string;
  batch_id: string | null;
  location_id: string | null;
  quantity: number;
  issued_to_student_id: string | null;
  issued_by: string;
  issued_at: string;
  op_case_id: string | null;
  notes: string | null;
}

export interface StockAdjustment {
  id: string;
  tenant_id: string;
  medicine_id: string;
  batch_id: string | null;
  location_id: string | null;
  quantity_delta: number;
  reason: string;
  adjusted_by: string;
  adjusted_at: string;
  notes: string | null;
}

export interface DashboardAggregate {
  total_institutions: number;
  active_academic_years: number;
  total_students: number;
  students_screened: number;
  upcoming_health_camps: number;
  open_op_cases: number;
  completed_assessments: number;
  low_stock_medicines: number;
  expiring_batches: number;
}

export interface ExportJob {
  id: string;
  tenant_id: string;
  report_type: string;
  status: string;
  created_at: string;
  completed_at: string | null;
  download_url: string | null;
}
