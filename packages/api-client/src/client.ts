import type {
  AccessPermissionRow,
  AssetRow,
  AssetAssignmentRow,
  PositionRow,
  ContractorRow,
  RecognitionRow,
  EngagementSurveyRow,
  EngagementResponseRow,
  EmployeeSkillRow,
  SuccessionPlanRow,
  BenefitPlanRow,
  BenefitEnrollmentRow,
  PoshCaseRow,
  DocumentRow,
  DocumentVersionRow,
  SignatureRequestRow,
  TravelRequestRow,
  DynamicFormRow,
  FormSubmissionRow,
  SavedReportRow,
  DashboardRow,
  WorkflowRow,
  WorkflowInstanceRow,
  ReportResultRow,
  NotificationTemplateRow,
  DocumentTemplateRow,
  CustomFieldDefinitionRow,
  CustomValueRow,
  AccessRoleRow,
  AccessUserRow,
  AttendanceCorrection,
  AttendanceRecord,
  AttendanceSummary,
  AuditEntry,
  Company,
  Department,
  Employee,
  EmployeeSalaryRow,
  ExpenseCategoryRow,
  ExpenseClaimRow,
  ExpenseItemRow,
  ServiceDeskCategoryRow,
  ServiceDeskTicketRow,
  ServiceDeskCommentRow,
  OnboardingCaseDetail,
  OnboardingCaseRow,
  OnboardingTaskRow,
  OnboardingTemplateRow,
  GoalRow,
  InterviewRow,
  LearningCertificationRow,
  LearningCourseRow,
  LearningEnrollmentRow,
  LearningSessionRow,
  Holiday,
  LeaveApplication,
  LeaveBalance,
  LeaveType,
  NotificationItem,
  NotificationPreferences,
  OfferRow,
  Page,
  PayrollRunRow,
  AnnouncementRow,
  DatabaseServerRow,
  InvoiceRow,
  MigrationRunRow,
  ProductModuleRow,
  PlatformAuditRow,
  PlatformOrganization,
  PlatformSettingRow,
  ProvisioningJobRow,
  ServiceHealthRow,
  SessionRow,
  SubscriptionRow,
  SupportAccessGrantRow,
  SupportCommentRow,
  SupportTicketRow,
  TenantModuleAssignmentRow,
  PayslipRow,
  PerformanceCycleRow,
  RequisitionRow,
  StatutoryPreviewBreakdown,
  StatutorySettingRow,
  ReviewFeedbackRow,
  ReviewRow,
  CompetencyRow,
  SalaryComponentRow,
  MeProfile,
  StageRow,
  ApplicationRow,
  CandidateRow,
  WorkforceAnalyticsResponse,
  // School Health types
  Institution,
  AcademicYear,
  SchoolClass,
  Section,
  Student,
  Guardian,
  Enrollment,
  ImportJob,
  ImportRow,
  HealthCamp,
  CampParticipant,
  AssessmentType,
  AssessmentTemplate,
  HealthAssessment,
  StudentHealthRecord,
  OPCase,
  ComplaintCategory,
  HealthFollowup,
  Medicine,
  MedicineCategory,
  MedicineBatch,
  InventoryLocation,
  StockBalance,
  StockTransaction,
  StockReceipt,
  StockIssue,
  StockAdjustment,
  DashboardAggregate,
  ExportJob,
} from "@workspace/shared/types";

export interface ApiClientConfig {
  baseUrl: string;
  /** Returns the current bearer token, or null when signed out. */
  getToken: () => string | null;
  /** Called on 401 so the host app can clear its session. */
  onUnauthorized?: () => void;
  /**
   * Called once on 401 to obtain a fresh access token (refresh-token rotation).
   * Return null when the session cannot be renewed.
   */
  onRefresh?: () => Promise<string | null>;
  /**
   * Active tenant-preview support grant. Sent as x-support-grant-id /
   * x-support-tenant-id on tenant API calls only (never auth/platform paths).
   */
  getSupportGrant?: () => { id: string; tenantId: string } | null;
}

let config: ApiClientConfig = { baseUrl: "", getToken: () => null };

/** Cap on a single HTTP request so a hung connection cannot spin forever. */
const REQUEST_TIMEOUT_MS = 30_000;

/**
 * The client never imports the host app's store. The app injects token access
 * at startup, keeping this package reusable across apps and testable in isolation.
 */
export function configureApiClient(next: ApiClientConfig): void {
  config = next;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  idempotencyKey?: string;
  /** Set on the refresh call itself so a 401 cannot trigger another refresh. */
  skipRefresh?: boolean;
  /** Validation 401s (e.g. wrong current password) must not sign the user out. */
  skipAuthHandling?: boolean;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const token = config.getToken();
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  if (options.idempotencyKey) headers["idempotency-key"] = options.idempotencyKey;
  // Tenant preview: grant headers route the request to the target tenant DB.
  // Auth and platform control-plane paths stay on the operator's own tenant.
  const grant = config.getSupportGrant?.();
  if (grant && !path.startsWith("/api/v1/auth") && !path.startsWith("/api/v1/platform")) {
    headers["x-support-grant-id"] = grant.id;
    headers["x-support-tenant-id"] = grant.tenantId;
  }

  let response: Response;
  try {
    response = await fetch(`${config.baseUrl}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "TimeoutError") {
      throw new ApiError(408, "TIMEOUT", "Request timed out");
    }
    throw new ApiError(
      0,
      "NETWORK_ERROR",
      error instanceof Error ? error.message : "Network request failed",
    );
  }

  if (response.status === 204) return undefined as T;

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const code = payload?.error?.code ?? "HTTP_ERROR";
    const message = payload?.error?.message ?? `Request failed (${response.status})`;
    if (response.status === 401 && token && !options.skipAuthHandling) {
      if (!options.skipRefresh && config.onRefresh) {
        const renewed = await config.onRefresh();
        if (renewed) return request<T>(path, { ...options, skipRefresh: true });
      }
      config.onUnauthorized?.();
    }
    throw new ApiError(response.status, code, message);
  }
  return payload as T;
}

export interface PageMeta {
  total: number;
  page: number;
  per_page: number;
}

/**
 * Paginated list endpoints nest the page inside the envelope's `data`
 * ({ data: { data: rows, meta } }). Unwrap to { data: rows, meta } so
 * `data` is the row array, as the declared method types promise.
 */
async function requestPage<T>(path: string): Promise<{ data: T[]; meta?: PageMeta }> {
  const payload = await request<{ data: { data: T[]; meta?: PageMeta } }>(path);
  const page = payload?.data;
  if (page && !Array.isArray(page) && Array.isArray(page.data)) {
    return { data: page.data, meta: page.meta };
  }
  return payload as unknown as { data: T[]; meta?: PageMeta };
}

function query(params: Record<string, string | number | boolean | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export interface LoginResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user_id: string;
  tenant_id: string;
  tenant_slug: string;
  email: string;
  full_name: string;
  roles: string[];
  permissions: string[];
}

export interface ProjectRow {
  id: string;
  code: string;
  name: string;
  description: string;
  status: string;
  owner_employee_id: string | null;
  start_date: string | null;
  end_date: string | null;
  budget_amount: string | null;
  currency: string;
  created_at: string;
  updated_at: string;
}

export interface TaskRow {
  id: string;
  project_id: string;
  title: string;
  description: string;
  status: string;
  assignee_employee_id: string | null;
  due_date: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectMemberRow {
  project_id: string;
  employee_id: string;
  role: string;
  created_at: string;
}

export interface MilestoneRow {
  id: string;
  project_id: string;
  title: string;
  due_date: string | null;
  done: boolean;
  created_at: string;
}

export interface ConnectWrappedKey {
  user_id: string;
  device_id: string;
  wrapped_dek_b64: string;
}

export interface ConnectEnvelope {
  v: number;
  alg: string;
  nonce_b64: string;
  ciphertext_b64?: string;
  meta_nonce_b64?: string;
  meta_ciphertext_b64?: string;
  wrapped_keys: ConnectWrappedKey[];
}

export interface ConnectDeviceRow {
  id: string;
  user_id: string;
  device_name: string;
  public_key_jwk: Record<string, unknown>;
  fingerprint: string;
  status: string;
  created_at: string;
  last_seen_at: string;
}

export interface ConnectDirectoryRow {
  user_id: string;
  employee_id: string | null;
  name: string;
  has_device: boolean;
}

export interface ConnectMember {
  user_id: string;
  name: string;
  role: string;
}

export interface ConnectConversationRow {
  id: string;
  kind: string;
  name: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  members: ConnectMember[];
}

export interface ConnectMessageRow {
  id: string;
  conversation_id: string;
  sender_user_id: string;
  kind: string;
  envelope: ConnectEnvelope;
  created_at: string;
}

export interface ConnectAttachmentRow {
  id: string;
  conversation_id: string;
  message_id: string | null;
  sender_user_id: string;
  envelope: ConnectEnvelope;
  size_bytes: number;
  created_at: string;
}

export interface LocationRow {
  id: string;
  name: string;
  code: string;
  city: string;
  country_code: string | null;
  timezone: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface DesignationRow {
  id: string;
  name: string;
  level: number | null;
  created_at: string;
}

export interface GlobalSearchHit {
  id: string;
  label: string;
  sub: string;
}

export interface ApprovalInboxItem {
  kind: string;
  id: string;
  title: string;
  subtitle: string;
  employee_id: string | null;
  created_at: string | null;
  href: string;
}

export const api = {
  login: (body: { tenant_slug: string; email: string; password: string; totp_code?: string }) =>
    request<{ data: LoginResponse }>("/api/v1/auth/login", { method: "POST", body }),

  refresh: (refresh_token: string) =>
    request<{ data: LoginResponse }>("/api/v1/auth/refresh", {
      method: "POST",
      body: { refresh_token },
      skipRefresh: true,
    }),

  ssoConfig: () =>
    request<{ data: { enabled: boolean; display_name: string } }>("/api/v1/auth/sso/config"),

  ssoExchange: (code: string) =>
    request<{ data: LoginResponse }>("/api/v1/auth/sso/exchange", {
      method: "POST",
      body: { code },
      skipAuthHandling: true,
    }),

  me: () => request<{ data: MeProfile }>("/api/v1/auth/me"),

  updateMe: (body: { full_name?: string; job_title?: string; language?: string; timezone?: string }) =>
    request<{ data: MeProfile }>("/api/v1/auth/me", { method: "PATCH", body }),

  changePassword: (current_password: string, new_password: string) =>
    request<void>("/api/v1/auth/change-password", {
      method: "POST",
      body: { current_password, new_password },
      skipAuthHandling: true,
    }),

  logout: () => request<void>("/api/v1/auth/logout", { method: "POST" }),

  sessions: () => request<{ data: SessionRow[] }>("/api/v1/auth/sessions"),

  revokeSession: (id: string) =>
    request<void>(`/api/v1/auth/sessions/${id}`, { method: "DELETE" }),

  mfaStatus: () => request<{ data: { enabled: boolean } }>("/api/v1/auth/mfa/status"),

  enrollMfa: () =>
    request<{ data: { secret: string; otpauth_url: string; recovery_codes: string[] } }>(
      "/api/v1/auth/mfa/enroll",
      { method: "POST" },
    ),

  activateMfa: (code: string) =>
    request<void>("/api/v1/auth/mfa/activate", {
      method: "POST",
      body: { code },
      // A wrong TOTP code is a validation 401, not an expired session.
      skipAuthHandling: true,
    }),

  disableMfa: (confirmation: { password?: string; code?: string }) =>
    request<void>("/api/v1/auth/mfa/disable", {
      method: "POST",
      body: confirmation,
      // A wrong password/code is a validation 401, not an expired session.
      skipAuthHandling: true,
    }),

  audit: (page = 1, perPage = 25) =>
    request<Page<Array<[string, string, string, string]>>>(
      `/api/v1/auth/audit${query({ page, per_page: perPage })}`,
    ),

  companies: () =>
    request<{ data: Company[] }>(`/api/v1/organization/companies${query({ page: 1, per_page: 100 })}`),

  createCompany: (body: { name: string; country_code: string; timezone?: string; locale?: string; currency?: string }) =>
    request<{ data: Company }>("/api/v1/organization/companies", { method: "POST", body }),

  departments: (companyId?: string) =>
    request<{ data: Department[] }>(
      `/api/v1/organization/departments${query({ company_id: companyId, page: 1, per_page: 100 })}`,
    ),

  createDepartment: (body: { company_id: string; name: string; code: string; parent_id?: string }) =>
    request<{ data: Department }>("/api/v1/organization/departments", { method: "POST", body }),

  employees: (params: {
    page?: number;
    per_page?: number;
    status?: string;
    department_id?: string;
    search?: string;
  }) => request<{ data: Employee[] }>(`/api/v1/employees${query({ ...params })}`),

  employee: (id: string) => request<{ data: Employee }>(`/api/v1/employees/${id}`),

  workforceAnalytics: () =>
    request<{ data: WorkforceAnalyticsResponse }>("/api/v1/employees/analytics"),

  createEmployee: (body: {
    employee_number: string;
    first_name: string;
    middle_name?: string;
    last_name: string;
    date_of_birth?: string;
    joining_date: string;
    designation: string;
    company_id: string;
    department_id?: string;
    manager_id?: string;
    account_email?: string;
    account_password?: string;
    account_roles?: string[];
  }) => request<{ data: Employee }>("/api/v1/employees", { method: "POST", body }),

  updateEmployee: (id: string, body: {
    first_name?: string;
    middle_name?: string;
    last_name?: string;
    date_of_birth?: string;
    employment_type?: string;
    designation?: string;
  }) => request<{ data: Employee }>(`/api/v1/employees/${id}`, { method: "PATCH", body }),

  deleteEmployee: (id: string) =>
    request<void>(`/api/v1/employees/${id}`, { method: "DELETE" }),

  updateEmployeeStatus: (id: string, body: { status: string; reason?: string }) =>
    request<{ data: Employee }>(`/api/v1/employees/${id}/status`, { method: "PATCH", body }),

  leaveTypes: () => request<{ data: LeaveType[] }>("/api/v1/leave/types"),

  leaveBalances: (params: { year?: number; employee_id?: string } = {}) =>
    request<{ data: LeaveBalance[] }>(`/api/v1/leave/balances${query(params)}`),

  leaveApplications: (params: { status?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: LeaveApplication[] }>(`/api/v1/leave/applications${query(params)}`),

  holidays: (params: { year?: number } = {}) =>
    request<{ data: Holiday[] }>(`/api/v1/leave/holidays${query(params)}`),

  applyLeave: (
    body: {
      leave_type_id: string;
      start_date: string;
      end_date: string;
      reason: string;
      half_day?: boolean;
    },
    idempotencyKey: string,
  ) =>
    request<{ data: { id: string; status: string; days: string } }>("/api/v1/leave/applications", {
      method: "POST",
      body,
      idempotencyKey,
    }),

  decideLeave: (
    id: string,
    body: { decision: "approve" | "reject"; comment?: string },
    idempotencyKey: string,
  ) =>
    request<{ data: { id: string; status: string } }>(
      `/api/v1/leave/applications/${id}/decision`,
      { method: "POST", body, idempotencyKey },
    ),

  notifications: (params: { unread?: boolean; page?: number; per_page?: number } = {}) =>
    request<{ data: NotificationItem[] }>(`/api/v1/notifications${query({ ...params })}`),

  unreadNotificationCount: () =>
    request<{ data: number }>("/api/v1/notifications/unread-count"),

  markNotificationRead: (id: string) =>
    request<void>(`/api/v1/notifications/${id}/read`, { method: "POST" }),

  markAllNotificationsRead: () =>
    request<void>("/api/v1/notifications/read-all", { method: "POST" }),

  notificationPreferences: () =>
    request<{ data: Partial<NotificationPreferences> }>("/api/v1/notifications/preferences"),

  updateNotificationPreferences: (prefs: NotificationPreferences) =>
    request<{ data: NotificationPreferences }>("/api/v1/notifications/preferences", {
      method: "PUT",
      body: prefs,
    }),

  attendanceToday: () => request<{ data: AttendanceRecord | null }>("/api/v1/attendance/today"),

  checkIn: () =>
    request<{ data: AttendanceRecord }>("/api/v1/attendance/check-in", { method: "POST" }),

  checkOut: () =>
    request<{ data: AttendanceRecord }>("/api/v1/attendance/check-out", { method: "POST" }),

  attendanceSummary: (params: { month?: string; employee_id?: string } = {}) =>
    request<{ data: AttendanceSummary }>(`/api/v1/attendance/summary${query(params)}`),

  attendanceRecords: (params: {
    from?: string;
    to?: string;
    employee_id?: string;
    page?: number;
    per_page?: number;
  } = {}) => request<{ data: AttendanceRecord[] }>(`/api/v1/attendance${query(params)}`),

  attendancePolicy: () =>
    request<{ data: { shift_start: string; shift_end: string; grace_minutes: number; half_day_minutes: number } }>(
      "/api/v1/attendance/policy",
    ),

  updateAttendancePolicy: (body: { shift_start: string; shift_end: string; grace_minutes: number; half_day_minutes: number }) =>
    request<{ data: { shift_start: string; shift_end: string; grace_minutes: number; half_day_minutes: number } }>("/api/v1/attendance/policy", { method: "PUT", body }),

  attendanceShifts: () =>
    request<{ data: Array<{ id: string; name: string; code: string; start_time: string; end_time: string; grace_minutes: number; half_day_minutes: number; is_active: boolean }> }>("/api/v1/attendance/shifts"),

  createAttendanceShift: (body: { name: string; code: string; start_time: string; end_time: string; grace_minutes?: number; half_day_minutes?: number }) =>
    request<{ data: { id: string } }>("/api/v1/attendance/shifts", { method: "POST", body }),

  corrections: (params: { status?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: AttendanceCorrection[] }>(`/api/v1/attendance/corrections${query(params)}`),

  createCorrection: (
    attendanceId: string,
    body: { requested_in?: string; requested_out?: string; reason: string },
  ) =>
    request<{ data: AttendanceCorrection }>(
      `/api/v1/attendance/${attendanceId}/corrections`,
      { method: "POST", body },
    ),

  decideCorrection: (id: string, body: { decision: "approve" | "reject"; note?: string }) =>
    request<{ data: { id: string; status: string } }>(
      `/api/v1/attendance/corrections/${id}/decision`,
      { method: "POST", body },
    ),

  payrollComponents: () =>
    request<{ data: SalaryComponentRow[] }>("/api/v1/payroll/components"),

  createPayrollComponent: (body: {
    code: string;
    name: string;
    kind: "earning" | "deduction";
    calc_type: "fixed" | "percent_of_basic";
    amount?: string;
    percent?: string;
  }) => request<{ data: SalaryComponentRow }>("/api/v1/payroll/components", { method: "POST", body }),

  updatePayrollComponent: (id: string, body: {
    name: string;
    kind: "earning" | "deduction";
    calc_type: "fixed" | "percent_of_basic";
    amount?: string | null;
    percent?: string | null;
    taxable?: boolean;
  }) => request<void>(`/api/v1/payroll/components/${id}`, { method: "PATCH", body }),

  deletePayrollComponent: (id: string) =>
    request<void>(`/api/v1/payroll/components/${id}`, { method: "DELETE" }),

  seedDefaultPayrollComponents: () =>
    request<{ data: { created: number } }>("/api/v1/payroll/components/seed-defaults", { method: "POST", body: {} }),

  payrollStatutorySettings: () =>
    request<{ data: StatutorySettingRow[] }>("/api/v1/payroll/statutory-settings"),

  upsertPayrollStatutorySetting: (body: {
    country_code: string;
    key: string;
    value: string;
    effective_from: string;
    effective_to?: string | null;
  }) => request<void>("/api/v1/payroll/statutory-settings", { method: "POST", body }),

  previewPayrollStatutory: (body: { gross: string; basic?: string | null }) =>
    request<{ data: StatutoryPreviewBreakdown }>("/api/v1/payroll/statutory/preview", { method: "POST", body }),

  payrollSalaries: (employeeId?: string) =>
    request<{ data: EmployeeSalaryRow[] }>(
      `/api/v1/payroll/salaries${query({ employee_id: employeeId, page: 1, per_page: 100 })}`,
    ),

  createPayrollSalary: (body: {
    employee_id: string;
    basic_amount: string;
    currency?: string;
    effective_from: string;
  }) => request<{ data: EmployeeSalaryRow }>("/api/v1/payroll/salaries", { method: "POST", body }),

  payrollRuns: () =>
    request<{ data: PayrollRunRow[] }>(`/api/v1/payroll/runs${query({ page: 1, per_page: 24 })}`),

  createPayrollRun: (body: { year: number; month: number }) =>
    request<{ data: PayrollRunRow }>("/api/v1/payroll/runs", { method: "POST", body }),

  payrollRun: (id: string) =>
    request<{ data: { run: PayrollRunRow; payslips: PayslipRow[] } }>(`/api/v1/payroll/runs/${id}`),

  processPayrollRun: (id: string) =>
    request<{ data: { run_id: string; employees: number; totals: { earnings: string; deductions: string; net: string } } }>(
      `/api/v1/payroll/runs/${id}/process`,
      { method: "POST" },
    ),

  approvePayrollRun: (id: string) =>
    request<void>(`/api/v1/payroll/runs/${id}/approve`, { method: "POST" }),

  finalizePayrollRun: (id: string) =>
    request<void>(`/api/v1/payroll/runs/${id}/finalize`, { method: "POST" }),

  exportPayrollRunCsv: (id: string) =>
    request<{ data: string }>(`/api/v1/payroll/runs/${id}/payslips.csv`),

  exportPayrollRunJournalCsv: (id: string) =>
    request<{ data: string }>(`/api/v1/payroll/runs/${id}/journal.csv`),

  resetPayrollRun: (id: string) =>
    request<void>(`/api/v1/payroll/runs/${id}/reset`, { method: "POST" }),

  payslips: (params: { employee_id?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: PayslipRow[] }>(`/api/v1/payroll/payslips${query(params)}`),

  payslip: (id: string) =>
    request<{ data: { payslip: PayslipRow; items: Array<[string, string, string, string]> } }>(
      `/api/v1/payroll/payslips/${id}`,
    ),

  deletePayslip: (id: string) =>
    request<void>(`/api/v1/payroll/payslips/${id}`, { method: "DELETE" }),

  recruitmentStages: () =>
    request<{ data: StageRow[] }>("/api/v1/recruitment/stages"),

  requisitions: (params: { status?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: RequisitionRow[] }>(`/api/v1/recruitment/requisitions${query(params)}`),

  createRequisition: (body: {
    company_id: string;
    department_id?: string;
    title: string;
    description?: string;
    employment_type?: string;
    openings?: number;
  }) => request<{ data: RequisitionRow }>("/api/v1/recruitment/requisitions", { method: "POST", body }),

  setRequisitionStatus: (id: string, status: string) =>
    request<{ data: RequisitionRow }>(`/api/v1/recruitment/requisitions/${id}/status`, {
      method: "POST",
      body: { status },
    }),

  candidates: (params: { page?: number; per_page?: number } = {}) =>
    request<{ data: CandidateRow[] }>(`/api/v1/recruitment/candidates${query(params)}`),

  createCandidate: (body: { first_name: string; last_name: string; email: string; phone?: string; source?: string }) =>
    request<{ data: CandidateRow }>("/api/v1/recruitment/candidates", { method: "POST", body }),

  applications: (params: { requisition_id?: string; stage?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: ApplicationRow[] }>(`/api/v1/recruitment/applications${query(params)}`),

  createApplication: (body: { requisition_id: string; candidate_id: string }) =>
    request<{ data: ApplicationRow }>("/api/v1/recruitment/applications", { method: "POST", body }),

  moveApplicationStage: (id: string, stage: string) =>
    request<{ data: ApplicationRow }>(`/api/v1/recruitment/applications/${id}/stage`, {
      method: "POST",
      body: { stage },
    }),

  interviews: (applicationId: string) =>
    request<{ data: InterviewRow[] }>(`/api/v1/recruitment/applications/${applicationId}/interviews`),

  scheduleInterview: (
    applicationId: string,
    body: { scheduled_at: string; mode?: string },
  ) =>
    request<{ data: InterviewRow }>(`/api/v1/recruitment/applications/${applicationId}/interviews`, {
      method: "POST",
      body,
    }),

  interviewFeedback: (id: string, body: { feedback: string; rating: number; outcome: string }) =>
    request<{ data: InterviewRow }>(`/api/v1/recruitment/interviews/${id}/feedback`, {
      method: "POST",
      body,
    }),

  offers: (applicationId: string) =>
    request<{ data: OfferRow[] }>(`/api/v1/recruitment/applications/${applicationId}/offers`),

  createOffer: (applicationId: string, body: { position_title: string; salary_amount: string; currency?: string }) =>
    request<{ data: OfferRow }>(`/api/v1/recruitment/applications/${applicationId}/offers`, {
      method: "POST",
      body,
    }),

  offerStatus: (id: string, status: string) =>
    request<{ data: OfferRow }>(`/api/v1/recruitment/offers/${id}/status`, {
      method: "POST",
      body: { status },
    }),

  performanceCycles: () =>
    request<{ data: PerformanceCycleRow[] }>("/api/v1/performance/cycles"),

  performanceMe: () =>
    request<{ data: { employee_id: string } }>("/api/v1/performance/me"),

  createPerformanceCycle: (body: { name: string; period_start: string; period_end: string }) =>
    request<{ data: PerformanceCycleRow }>("/api/v1/performance/cycles", { method: "POST", body }),

  setPerformanceCycleStatus: (id: string, status: string) =>
    request<{ data: PerformanceCycleRow }>(`/api/v1/performance/cycles/${id}/status`, {
      method: "POST",
      body: { status },
    }),

  competencies: () =>
    request<{ data: CompetencyRow[] }>("/api/v1/performance/competencies"),

  createCompetency: (body: { name: string; description?: string }) =>
    request<{ data: CompetencyRow }>("/api/v1/performance/competencies", { method: "POST", body }),

  goals: (params: { cycle_id?: string; employee_id?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: GoalRow[] }>(`/api/v1/performance/goals${query(params)}`),

  createGoal: (body: {
    cycle_id?: string;
    employee_id?: string;
    title: string;
    description?: string;
    category?: string;
    weight?: string;
  }) => request<{ data: GoalRow }>("/api/v1/performance/goals", { method: "POST", body }),

  updateGoal: (id: string, body: { progress?: string; status?: string }) =>
    request<{ data: GoalRow }>(`/api/v1/performance/goals/${id}`, { method: "PATCH", body }),

  reviews: (params: { cycle_id?: string; status?: string; employee_id?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: ReviewRow[] }>(`/api/v1/performance/reviews${query(params)}`),

  createReview: (body: { cycle_id: string; employee_id: string }) =>
    request<{ data: ReviewRow }>("/api/v1/performance/reviews", { method: "POST", body }),

  submitSelfAssessment: (id: string, selfAssessment: string) =>
    request<{ data: ReviewRow }>(`/api/v1/performance/reviews/${id}/self`, {
      method: "POST",
      body: { self_assessment: selfAssessment },
    }),

  submitManagerAssessment: (id: string, body: { manager_assessment: string; rating: string }) =>
    request<{ data: ReviewRow }>(`/api/v1/performance/reviews/${id}/manager`, { method: "POST", body }),

  reviewFeedback: (id: string) =>
    request<{ data: ReviewFeedbackRow[] }>(`/api/v1/performance/reviews/${id}/feedback`),

  addReviewFeedback: (id: string, body: { kind?: string; comment: string }) =>
    request<{ data: ReviewFeedbackRow }>(`/api/v1/performance/reviews/${id}/feedback`, {
      method: "POST",
      body,
    }),

  rateCompetency: (reviewId: string, body: { competency_id: string; rating: string }) =>
    request<void>(`/api/v1/performance/reviews/${reviewId}/competencies`, { method: "POST", body }),

  learningCourses: () =>
    request<{ data: LearningCourseRow[] }>("/api/v1/learning/courses"),

  createLearningCourse: (body: {
    title: string;
    description?: string;
    category?: string;
    duration_minutes?: number;
    is_mandatory?: boolean;
  }) => request<{ data: LearningCourseRow }>("/api/v1/learning/courses", { method: "POST", body }),

  learningSessions: (courseId?: string) =>
    request<{ data: LearningSessionRow[] }>(
      `/api/v1/learning/sessions${query({ course_id: courseId, page: 1, per_page: 100 })}`,
    ),

  createLearningSession: (
    courseId: string,
    body: { starts_at: string; ends_at: string; location?: string; facilitator?: string; capacity?: number },
  ) =>
    request<{ data: LearningSessionRow }>(`/api/v1/learning/courses/${courseId}/sessions`, {
      method: "POST",
      body,
    }),

  enrollInSession: (sessionId: string) =>
    request<{ data: LearningEnrollmentRow }>(`/api/v1/learning/sessions/${sessionId}/enroll`, {
      method: "POST",
    }),

  learningEnrollments: (params: { employee_id?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: LearningEnrollmentRow[] }>(`/api/v1/learning/enrollments${query(params)}`),

  updateEnrollmentStatus: (id: string, body: { status: string; score?: string }) =>
    request<{ data: LearningEnrollmentRow }>(`/api/v1/learning/enrollments/${id}/status`, {
      method: "POST",
      body,
    }),

  learningCertifications: (params: { employee_id?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: LearningCertificationRow[] }>(`/api/v1/learning/certifications${query(params)}`),

  createLearningCertification: (body: {
    employee_id: string;
    name: string;
    issuer?: string;
    issued_on: string;
    expires_on?: string;
  }) => request<{ data: LearningCertificationRow }>("/api/v1/learning/certifications", { method: "POST", body }),

  expenseCategories: () =>
    request<{ data: ExpenseCategoryRow[] }>("/api/v1/expenses/categories"),

  createExpenseCategory: (body: { name: string; max_amount_per_item?: string }) =>
    request<{ data: ExpenseCategoryRow }>("/api/v1/expenses/categories", { method: "POST", body }),

  expenseClaims: (params: { status?: string; employee_id?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: ExpenseClaimRow[] }>(`/api/v1/expenses/claims${query(params)}`),

  createExpenseClaim: (body: {
    title: string;
    currency?: string;
    items: Array<{ category_id: string; expense_date: string; amount: string; description?: string }>;
  }) => request<{ data: ExpenseClaimRow }>("/api/v1/expenses/claims", { method: "POST", body }),

  expenseClaim: (id: string) =>
    request<{ data: { claim: ExpenseClaimRow; items: ExpenseItemRow[] } }>(`/api/v1/expenses/claims/${id}`),

  setExpenseClaimStatus: (id: string, body: { status: string; note?: string }) =>
    request<{ data: ExpenseClaimRow }>(`/api/v1/expenses/claims/${id}/status`, { method: "POST", body }),

  serviceDeskCategories: () =>
    request<{ data: ServiceDeskCategoryRow[] }>("/api/v1/servicedesk/categories"),

  createServiceDeskCategory: (body: { name: string; description?: string }) =>
    request<{ data: ServiceDeskCategoryRow }>("/api/v1/servicedesk/categories", { method: "POST", body }),

  serviceDeskTickets: (params: { status?: string; priority?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: ServiceDeskTicketRow[] }>(`/api/v1/servicedesk/tickets${query(params)}`),

  createServiceDeskTicket: (body: {
    subject: string;
    description?: string;
    category_id?: string;
    priority?: string;
  }) => request<{ data: ServiceDeskTicketRow }>("/api/v1/servicedesk/tickets", { method: "POST", body }),

  serviceDeskTicket: (id: string) =>
    request<{ data: { ticket: ServiceDeskTicketRow; comments: ServiceDeskCommentRow[] } }>(
      `/api/v1/servicedesk/tickets/${id}`,
    ),

  setServiceDeskTicketStatus: (id: string, body: { status: string; note?: string }) =>
    request<{ data: ServiceDeskTicketRow }>(`/api/v1/servicedesk/tickets/${id}/status`, { method: "POST", body }),

  assignServiceDeskTicket: (id: string, body: { assignee_user_id: string | null }) =>
    request<{ data: ServiceDeskTicketRow }>(`/api/v1/servicedesk/tickets/${id}/assign`, { method: "POST", body }),

  addServiceDeskComment: (id: string, body: { body: string; is_internal?: boolean }) =>
    request<{ data: ServiceDeskCommentRow }>(`/api/v1/servicedesk/tickets/${id}/comments`, { method: "POST", body }),

  onboardingTemplates: () => request<{ data: OnboardingTemplateRow[] }>("/api/v1/onboarding/templates"),

  createOnboardingTemplate: (body: {
    kind: "onboarding" | "offboarding";
    name: string;
    tasks?: { title: string; description?: string; offset_days?: number; is_required?: boolean }[];
  }) => request<{ data: OnboardingTemplateRow }>("/api/v1/onboarding/templates", { method: "POST", body }),

  onboardingCases: (params: { kind?: string; status?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: OnboardingCaseRow[] }>(`/api/v1/onboarding/cases${query(params)}`),

  onboardingCase: (id: string) => request<{ data: OnboardingCaseDetail }>(`/api/v1/onboarding/cases/${id}`),

  createOnboardingCase: (body: { employee_id: string; template_id: string; start_date: string }) =>
    request<{ data: OnboardingCaseDetail }>("/api/v1/onboarding/cases", { method: "POST", body }),

  setOnboardingCaseStatus: (id: string, body: { status: string }) =>
    request<{ data: OnboardingCaseRow }>(`/api/v1/onboarding/cases/${id}/status`, { method: "POST", body }),

  setOnboardingTaskStatus: (id: string, body: { status: string }) =>
    request<{ data: OnboardingTaskRow }>(`/api/v1/onboarding/tasks/${id}/status`, { method: "POST", body }),

  accessUsers: (params: { page?: number; per_page?: number; search?: string } = {}) =>
    requestPage<AccessUserRow>(`/api/v1/auth/access/users${query(params)}`),

  accessRoles: (params: { page?: number; per_page?: number; search?: string } = {}) =>
    requestPage<AccessRoleRow>(`/api/v1/auth/access/roles${query(params)}`),

  accessPermissions: () => request<{ data: AccessPermissionRow[] }>("/api/v1/auth/access/permissions"),

  grantAccessRole: (id: string, role: string) =>
    request<void>(`/api/v1/auth/access/users/${id}/roles`, { method: "POST", body: { role } }),

  revokeAccessRole: (id: string, role: string) =>
    request<void>(`/api/v1/auth/access/users/${id}/roles/${encodeURIComponent(role)}`, { method: "DELETE" }),

  grantAccessPermission: (id: string, code: string) =>
    request<void>(`/api/v1/auth/access/users/${id}/permissions`, { method: "POST", body: { code } }),

  grantAllAccessPermissions: (id: string) =>
    request<void>(`/api/v1/auth/access/users/${id}/grant-all-permissions`, { method: "POST" }),

  revokeAccessPermission: (id: string, code: string) =>
    request<void>(`/api/v1/auth/access/users/${id}/permissions/${encodeURIComponent(code)}`, {
      method: "DELETE",
    }),

  createAccessUser: (body: { email: string; full_name: string; password: string; roles: string[] }) =>
    request<{ data: { id: string } }>("/api/v1/auth/access/users", { method: "POST", body }),

  setAccessUserStatus: (id: string, status: string) =>
    request<void>(`/api/v1/auth/access/users/${id}/status`, { method: "PATCH", body: { status } }),

  revokeAccessUserSessions: (id: string) =>
    request<void>(`/api/v1/auth/access/users/${id}/sessions`, { method: "DELETE" }),

  platformDashboardStats: () =>
    request<{ data: Record<string, unknown> }>("/api/v1/platform/dashboard/stats"),

  platformTenantAdmins: () =>
    request<{
      data: {
        admins: Array<{
          id: string;
          tenant_slug: string;
          tenant_name: string;
          email: string;
          full_name: string;
          status: string;
          mfa_enabled: boolean;
          roles: string[];
        }>;
        unavailable_tenants: number;
        tenants_total: number;
      };
    }>("/api/v1/platform/tenant-admins"),

  platformUpdateTenantAdmin: (body: {
    tenant_slug: string;
    user_id?: string;
    new_email?: string;
    full_name?: string;
    new_password?: string;
  }) =>
    request<{ data: { tenant_slug: string; user_id: string; email: string; full_name: string; password_changed: boolean } }>(
      "/api/v1/platform/tenant-admins/update",
      { method: "PATCH", body },
    ),

  platformIncidents: () => request<{ data: Array<Record<string, unknown>> }>("/api/v1/platform/incidents"),

  createPlatformIncident: (body: { title: string; severity?: string; service?: string; detail?: string }) =>
    request<{ data: Record<string, unknown> }>("/api/v1/platform/incidents", { method: "POST", body }),

  updatePlatformIncident: (id: string, status: string) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/incidents/${id}`, {
      method: "PATCH",
      body: { status },
    }),

  updatePlatformInvoiceStatus: (id: string, status: string) =>
    request<{ data: unknown }>(`/api/v1/platform/invoices/${id}`, { method: "PATCH", body: { status } }),

  recordPlatformInvoicePayment: (id: string, body: { amount: string; currency?: string; reference?: string }) =>
    request<{ data: unknown }>(`/api/v1/platform/invoices/${id}/payments`, { method: "POST", body }),

  studioUpdatePlan: (code: string, body: Record<string, unknown>) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/billing/plans/${code}`, {
      method: "PATCH",
      body,
    }),

  studioSetTenantFeature: (tenantId: string, featureCode: string, enabled: boolean) =>
    request<{ data: Record<string, unknown> }>(
      `/api/v1/platform/studio/tenant-features/${tenantId}/${featureCode}`,
      { method: "PUT", body: { enabled } },
    ),

  registerDatabaseServer: (body: { tenant_id: string; host: string; port: number; provider?: string; region?: string }) =>
    request<{ data: unknown }>("/api/v1/platform/database-servers", { method: "POST", body }),

  setDatabaseServerStatus: (tenantId: string, status: string) =>
    request<void>(`/api/v1/platform/database-servers/${tenantId}`, { method: "PATCH", body: { status } }),

  createAccessRole: (body: { name: string; permissions: string[]; color?: string | null }) =>
    request<{ data: { id: string; name: string } }>("/api/v1/auth/access/roles", { method: "POST", body }),

  updateAccessRole: (name: string, body: { permissions: string[]; label?: string; color?: string | null }) =>
    request<void>(`/api/v1/auth/access/roles/${encodeURIComponent(name)}`, { method: "PATCH", body }),

  deleteAccessRole: (name: string) =>
    request<void>(`/api/v1/auth/access/roles/${encodeURIComponent(name)}`, { method: "DELETE" }),

  studioModules: () => request<{ data: Array<Record<string, unknown>> }>("/api/v1/platform/studio/modules"),
  studioCreateModule: (body: Record<string, unknown>) =>
    request<{ data: Record<string, unknown> }>("/api/v1/platform/studio/modules", { method: "POST", body }),
  studioModuleDetail: (code: string) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/modules/${code}`),
  studioUpdateModule: (code: string, body: Record<string, unknown>) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/modules/${code}`, { method: "PATCH", body }),
  studioLifecycle: (code: string, lifecycle: string) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/modules/${code}/lifecycle`, {
      method: "POST", body: { lifecycle },
    }),
  studioGenerate: (code: string) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/modules/${code}/generate`, {
      method: "POST",
    }),
  studioValidate: (code: string) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/modules/${code}/validate`, {
      method: "POST",
    }),
  tenantModules: () =>
    request<{ data: { plan: string | null; tenant_id: string; modules: Array<Record<string, unknown>>; features: Array<Record<string, unknown>> } }>(
      "/api/v1/organization/modules",
    ),

  createTenantModuleRequest: (body: { module_code: string; kind?: string; message?: string }) =>
    request<{ data: Record<string, unknown> }>("/api/v1/organization/module-requests", { method: "POST", body }),

  organizationModuleMatrix: (id: string) =>
    request<{ data: { tenant_id: string; plan: string | null; modules: Array<Record<string, unknown>> } }>(
      `/api/v1/platform/studio/organizations/${id}/module-matrix`,
    ),

  platformModuleRequests: () =>
    request<{ data: Array<Record<string, unknown>> }>("/api/v1/platform/studio/module-requests"),

  decideModuleRequest: (id: string, status: string) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/module-requests/${id}`, {
      method: "PATCH",
      body: { status },
    }),

  studioModuleManifest: (code: string) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/modules/${code}/manifest`),

  studioTestRelease: (code: string) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/modules/${code}/test`, {
      method: "POST",
    }),
  studioPublish: (code: string) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/modules/${code}/publish`, {
      method: "POST",
    }),
  studioApis: () => request<{ data: Array<Record<string, unknown>> }>("/api/v1/platform/studio/apis"),
  studioCreateApi: (body: Record<string, unknown>) =>
    request<{ data: Record<string, unknown> }>("/api/v1/platform/studio/apis", { method: "POST", body }),
  studioGenerateApi: (id: string) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/apis/${id}/generate`, {
      method: "POST",
    }),
  studioUpdateApi: (id: string, body: Record<string, unknown>) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/apis/${id}`, {
      method: "PATCH",
      body,
    }),

  studioUpdateFeature: (code: string, body: Record<string, unknown>) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/features/${code}`, {
      method: "PATCH",
      body,
    }),

  studioUpdateService: (identifier: string, body: Record<string, unknown>) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/services/${identifier}`, {
      method: "PATCH",
      body,
    }),

  studioTestApi: (id: string, body: Record<string, unknown>) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/apis/${id}/test`, {
      method: "POST", body,
    }),
  studioServices: () => request<{ data: Array<Record<string, unknown>> }>("/api/v1/platform/studio/services"),
  studioFeatures: () => request<{ data: Array<Record<string, unknown>> }>("/api/v1/platform/studio/features"),
  studioCreateFeature: (body: Record<string, unknown>) =>
    request<{ data: Record<string, unknown> }>("/api/v1/platform/studio/features", { method: "POST", body }),
  studioReleases: () => request<{ data: Array<Record<string, unknown>> }>("/api/v1/platform/studio/releases"),
  studioEntitlement: (tenantId: string, moduleCode: string) =>
    request<{ data: Record<string, unknown> }>(
      `/api/v1/platform/studio/entitlements/${tenantId}/${moduleCode}`,
    ),
  studioMetrics: () => request<{ data: Record<string, unknown> }>("/api/v1/platform/studio/metrics"),
  studioEntities: () => request<{ data: Array<Record<string, unknown>> }>("/api/v1/platform/studio/schema/entities"),
  studioCreateEntity: (body: Record<string, unknown>) =>
    request<{ data: Record<string, unknown> }>("/api/v1/platform/studio/schema/entities", { method: "POST", body }),
  studioColumns: (id: string) =>
    request<{ data: Array<Record<string, unknown>> }>(`/api/v1/platform/studio/schema/entities/${id}/columns`),
  studioAddColumn: (id: string, body: Record<string, unknown>) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/schema/entities/${id}/columns`, { method: "POST", body }),
  studioPreviewEntity: (id: string) =>
    request<{ data: { sql: string } }>(`/api/v1/platform/studio/schema/entities/${id}/preview`),
  studioGenerateMigration: (id: string) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/schema/entities/${id}/generate`, { method: "POST" }),
  studioSchemaMigrations: () =>
    request<{ data: Array<Record<string, unknown>> }>("/api/v1/platform/studio/schema/migrations"),
  studioApplyMigration: (id: string, body: Record<string, unknown>) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/schema/entities/${id}/apply`, { method: "POST", body }),
  studioPlans: () => request<{ data: Array<Record<string, unknown>> }>("/api/v1/platform/studio/billing/plans"),
  studioCreatePlan: (body: Record<string, unknown>) =>
    request<{ data: Record<string, unknown> }>("/api/v1/platform/studio/billing/plans", { method: "POST", body }),
  studioPlanModules: (code: string) =>
    request<{ data: Array<Record<string, unknown>> }>(`/api/v1/platform/studio/billing/plans/${code}/modules`),
  studioSetPlanModules: (code: string, modules: string[]) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/billing/plans/${code}/modules`, {
      method: "PUT", body: { modules },
    }),
  studioSyncEntitlements: (tenantId: string) =>
    request<{ data: Record<string, unknown> }>("/api/v1/platform/studio/billing/sync-entitlements", {
      method: "POST", body: { tenant_id: tenantId },
    }),
  studioIntegrations: () =>
    request<{ data: Array<Record<string, unknown>> }>("/api/v1/platform/studio/integrations"),
  studioCreateIntegration: (body: Record<string, unknown>) =>
    request<{ data: Record<string, unknown> }>("/api/v1/platform/studio/integrations", { method: "POST", body }),
  studioTestIntegration: (id: string) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/integrations/${id}/test`, { method: "POST" }),
  studioIntegrationDeliveries: (id: string) =>
    request<{ data: Array<Record<string, unknown>> }>(`/api/v1/platform/studio/integrations/${id}/deliveries`),

  platformOrganizations: (params: {
    status?: string;
    plan?: string;
    db_status?: string;
    search?: string;
    page?: number;
    per_page?: number;
  } = {}) =>
    request<{ data: PlatformOrganization[]; meta?: { total: number; page: number; per_page: number } }>(
      `/api/v1/platform/organizations${query(params)}`,
    ),

  updatePlatformOrganization: (
    id: string,
    body: {
      name?: string;
      billing_contact_email?: string;
      region?: string;
      timezone?: string;
      locale?: string;
      currency?: string;
    },
  ) =>
    request<{ data: PlatformOrganization }>(`/api/v1/platform/organizations/${id}`, {
      method: "PATCH",
      body,
    }),

  verifyPlatformTenantDatabase: (id: string) =>
    request<{ data: { database: string; status: string; healthy: boolean } }>(
      `/api/v1/platform/tenants/${id}/verify-database`,
      { method: "POST" },
    ),

  platformBackups: () =>
    request<{
      data: Array<{
        file: string;
        tenant_id: string;
        tenant_name: string;
        tenant_slug: string;
        size: number;
        created_at: string | null;
      }>;
    }>("/api/v1/platform/backups"),

  platformUsage: () =>
    request<{
      data: Array<{
        tenant_slug: string;
        tenant_name: string;
        reachable: boolean;
        database_size_bytes?: number | null;
        connections?: number | null;
      }>;
    }>("/api/v1/platform/usage"),

  platformSecretsStatus: () =>
    request<{ data: Array<{ name: string; purpose: string; configured: boolean }> }>(
      "/api/v1/platform/security/secrets-status",
    ),

  cancelProvisioningJob: (id: string) =>
    request<void>(`/api/v1/platform/provisioning/jobs/${id}/cancel`, { method: "POST" }),

  createAccessInvite: (body: { email: string; full_name?: string; role?: string }) =>
    request<{ data: { id: string; email: string; role: string; token: string } }>(
      "/api/v1/auth/access/invites",
      { method: "POST", body },
    ),

  acceptAccessInvite: (body: { token: string; password: string; full_name?: string }) =>
    request<{ data: { id: string; email: string; role: string } }>("/api/v1/auth/access/invites/accept", {
      method: "POST",
      body,
      skipAuthHandling: true,
    }),

  studioTenantFeatures: (tenantId: string) =>
    request<{ data: Array<Record<string, unknown>> }>(
      `/api/v1/platform/studio/tenant-features/${tenantId}`,
    ),

  platformOrganization: (id: string) =>
    request<{ data: PlatformOrganization }>(`/api/v1/platform/organizations/${id}`),

  createPlatformOrganization: (body: {
    name: string;
    slug: string;
    admin_email: string;
    admin_full_name: string;
    admin_password: string;
    plan?: string;
  }) =>
    request<{ data: PlatformOrganization }>("/api/v1/platform/organizations", { method: "POST", body }),

  provisionPlatformOrganization: (
    id: string,
    admin?: { admin_email: string; admin_full_name: string; admin_password: string },
  ) =>
    request<{ data: PlatformOrganization }>(`/api/v1/platform/organizations/${id}/provision`, {
      method: "POST",
      body: admin,
    }),

  setPlatformOrganizationStatus: (id: string, status: "active" | "suspended") =>
    request<{ data: PlatformOrganization }>(`/api/v1/platform/organizations/${id}/status`, {
      method: "PATCH",
      body: { status },
    }),

  platformOrganizationHealth: (id: string) =>
    request<{ data: { database: string; status: string; healthy: boolean } }>(
      `/api/v1/platform/organizations/${id}/database-health`,
    ),

  platformOrganizationUsage: (id: string) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/organizations/${id}/usage`),

  platformOrganizationEvents: (id: string) =>
    request<{ data: Array<{ id: number; event: string; created_at: string }> }>(
      `/api/v1/platform/organizations/${id}/events`,
    ),

  listPlatformTenantBackups: (id: string) =>
    request<{ data: Array<{ file: string; size: number }> }>(
      `/api/v1/platform/organizations/${id}/backups`,
    ),

  backupPlatformTenant: (id: string) =>
    request<{ data: { file: string; size: number } }>(
      `/api/v1/platform/organizations/${id}/backups`,
      { method: "POST" },
    ),

  restorePlatformTenant: (id: string, file: string) =>
    request<{ data: { restored: string } }>(`/api/v1/platform/organizations/${id}/restore`, {
      method: "POST",
      body: { file },
    }),

  decommissionPlatformOrganization: (id: string, purge: boolean) =>
    request<{ data: { decommissioned: boolean; purged: boolean } }>(
      `/api/v1/platform/organizations/${id}/decommission`,
      { method: "POST", body: { purge } },
    ),

  migratePlatformTenant: (id: string) =>
    request<{ data: { tenant_id: string; schema_version: number } }>(
      `/api/v1/platform/migrations/tenants/${id}`,
      { method: "POST" },
    ),

  migrateAllPlatformTenants: () =>
    request<{ data: { migrated: unknown[]; failed: string[] } }>(
      "/api/v1/platform/migrations/all",
      { method: "POST" },
    ),

  platformProvisioningJobs: (params: { tenant_id?: string; status?: string } = {}) =>
    request<{ data: ProvisioningJobRow[] }>(`/api/v1/platform/provisioning/jobs${query(params)}`),

  platformMigrationRuns: () => request<{ data: MigrationRunRow[] }>("/api/v1/platform/migrations"),

  platformDatabaseServers: () =>
    request<{ data: DatabaseServerRow[] }>("/api/v1/platform/database-servers"),

  platformAuditLogs: (params: {
    actor_id?: string;
    action?: string;
    target_id?: string;
    from?: string;
    to?: string;
    page?: number;
    per_page?: number;
  } = {}) => request<{ data: PlatformAuditRow[] }>(`/api/v1/platform/audit-logs${query(params)}`),

  platformAuditLogsExportUrl: (params: Record<string, string | number | undefined> = {}) =>
    `/api/v1/platform/audit-logs/export${query(params)}`,

  platformServiceHealth: () =>
    request<{ data: ServiceHealthRow[] }>("/api/v1/platform/service-health"),

  platformSettings: () => request<{ data: PlatformSettingRow[] }>("/api/v1/platform/settings"),

  platformSupportAccessGrants: () =>
    request<{ data: SupportAccessGrantRow[] }>("/api/v1/platform/support/access-grants"),

  createSupportAccessGrant: (body: {
    tenant_id: string;
    scopes?: string[];
    reason: string;
    expires_in_minutes: number;
  }) =>
    request<{ data: SupportAccessGrantRow }>("/api/v1/platform/support/access-grants", {
      method: "POST",
      body,
    }),

  revokeSupportAccessGrant: (id: string) =>
    request<void>(`/api/v1/platform/support/access-grants/${id}`, { method: "DELETE" }),

  setPlatformSetting: (key: string, value: string) =>
    request<void>(`/api/v1/platform/settings/${encodeURIComponent(key)}`, {
      method: "PUT",
      body: { value },
    }),

  deletePlatformSetting: (key: string) =>
    request<void>(`/api/v1/platform/settings/${encodeURIComponent(key)}`, { method: "DELETE" }),

  platformSubscriptions: () =>
    request<{ data: SubscriptionRow[] }>("/api/v1/platform/subscriptions"),

  setPlatformSubscription: (
    id: string,
    body: {
      plan: string;
      status: string;
      limits?: Record<string, unknown>;
      trial_ends_at?: string;
      period_ends_at?: string;
      cancel_at_period_end?: boolean;
    },
  ) =>
    request<{ data: SubscriptionRow }>(`/api/v1/platform/subscriptions/${id}`, {
      method: "PUT",
      body,
    }),

  platformInvoices: () => request<{ data: InvoiceRow[] }>("/api/v1/platform/invoices"),

  platformInvoice: (id: string) =>
    request<{ data: InvoiceRow }>(`/api/v1/platform/invoices/${id}`),

  createPlatformInvoice: (body: {
    tenant_id: string;
    plan: string;
    amount: string;
    currency?: string;
    status?: string;
    reference?: string | null;
  }) =>
    request<{ data: InvoiceRow }>("/api/v1/platform/invoices", { method: "POST", body }),

  platformModules: () => request<{ data: ProductModuleRow[] }>("/api/v1/platform/modules"),

  setPlatformModuleEnabled: (code: string, enabled: boolean) =>
    request<void>(`/api/v1/platform/modules/${encodeURIComponent(code)}`, {
      method: "PATCH",
      body: { enabled },
    }),

  platformModuleAssignments: () =>
    request<{ data: TenantModuleAssignmentRow[] }>("/api/v1/platform/module-assignments"),

  setPlatformModuleAssignment: (tenantId: string, code: string, enabled: boolean) =>
    request<void>(
      `/api/v1/platform/module-assignments/${tenantId}/${encodeURIComponent(code)}`,
      { method: "PUT", body: { enabled } },
    ),

  bulkSetPlatformModule: (
    code: string,
    tenantIds: string[],
    enabled: boolean,
  ) =>
    request<{
      data: {
        module_code: string;
        enabled: boolean;
        requested: number;
        succeeded: number;
        failed: number;
        results: Array<{ tenant_id: string; ok: boolean; error: string | null }>;
      };
    }>(`/api/v1/platform/modules/${encodeURIComponent(code)}/bulk`, {
      method: "POST",
      body: { tenant_ids: tenantIds, enabled },
    }),

  platformSupportTickets: () =>
    request<{ data: SupportTicketRow[] }>("/api/v1/platform/support/tickets"),

  supportTicket: (id: string) =>
    request<{ data: SupportTicketRow }>(`/api/v1/platform/support/tickets/${id}`),

  createSupportTicket: (body: {
    tenant_id?: string | null;
    title: string;
    description?: string;
    category?: string;
    priority?: string;
    assignee?: string | null;
    sla_due_at?: string | null;
  }) =>
    request<{ data: SupportTicketRow }>("/api/v1/platform/support/tickets", { method: "POST", body }),

  updateSupportTicket: (
    id: string,
    body: { status?: string; priority?: string; assignee?: string | null },
  ) =>
    request<{ data: SupportTicketRow }>(`/api/v1/platform/support/tickets/${id}`, {
      method: "PATCH",
      body,
    }),

  supportTicketComments: (id: string) =>
    request<{ data: SupportCommentRow[] }>(`/api/v1/platform/support/tickets/${id}/comments`),

  addSupportComment: (id: string, body: { body: string; internal?: boolean; attachment_url?: string | null }) =>
    request<{ data: SupportCommentRow }>(`/api/v1/platform/support/tickets/${id}/comments`, {
      method: "POST",
      body,
    }),

  platformAnnouncements: () =>
    request<{ data: AnnouncementRow[] }>("/api/v1/platform/announcements"),

  createPlatformAnnouncement: (body: {
    title: string;
    body?: string;
    kind?: string;
    starts_at?: string | null;
    ends_at?: string | null;
  }) =>
    request<{ data: AnnouncementRow }>("/api/v1/platform/announcements", { method: "POST", body }),

  retryPlatformProvisioningJob: (id: string) =>
    request<{ data: ProvisioningJobRow }>(`/api/v1/platform/provisioning/jobs/${id}/retry`, {
      method: "POST",
    }),

  assets: (params: { status?: string; category?: string; search?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: AssetRow[] }>(`/api/v1/assets${query(params)}`),

  createAsset: (body: {
    asset_tag: string;
    name: string;
    category?: string;
    serial_number?: string;
    purchase_date?: string;
    purchase_cost?: string;
    currency?: string;
    condition?: string;
    notes?: string;
  }) => request<{ data: AssetRow }>("/api/v1/assets", { method: "POST", body }),

  assignAsset: (id: string, body: { employee_id: string; notes?: string }) =>
    request<{ data: AssetAssignmentRow }>(`/api/v1/assets/${id}/assign`, { method: "POST", body }),

  returnAsset: (id: string) =>
    request<{ data: AssetRow }>(`/api/v1/assets/${id}/return`, { method: "POST", body: {} }),

  setAssetStatus: (id: string, body: { status: string }) =>
    request<{ data: AssetRow }>(`/api/v1/assets/${id}/status`, { method: "POST", body }),

  workforcePositions: (params: { company_id?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: PositionRow[] }>(`/api/v1/workforce/positions${query(params)}`),

  createPosition: (body: {
    company_id: string;
    department_id?: string;
    title: string;
    level?: string;
    headcount_planned: number;
    annual_budget?: string;
    currency?: string;
  }) => request<{ data: PositionRow }>("/api/v1/workforce/positions", { method: "POST", body }),

  updatePosition: (id: string, body: { headcount_planned?: number; annual_budget?: string; status?: string; level?: string }) =>
    request<{ data: PositionRow }>(`/api/v1/workforce/positions/${id}`, { method: "PATCH", body }),

  contractors: (params: { company_id?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: ContractorRow[] }>(`/api/v1/workforce/contractors${query(params)}`),

  createContractor: (body: {
    company_id: string;
    vendor_name: string;
    worker_name: string;
    role_title: string;
    manager_employee_id?: string;
    start_date: string;
    end_date: string;
    daily_rate: string;
    currency?: string;
  }) => request<{ data: ContractorRow }>("/api/v1/workforce/contractors", { method: "POST", body }),

  setContractorStatus: (id: string, body: { status: string }) =>
    request<{ data: ContractorRow }>(`/api/v1/workforce/contractors/${id}/status`, { method: "POST", body }),

  recognitions: (params: { page?: number; per_page?: number } = {}) =>
    request<{ data: RecognitionRow[] }>(`/api/v1/performance/recognitions${query(params)}`),

  createRecognition: (body: { receiver_employee_id: string; category?: string; message: string; points?: number }) =>
    request<{ data: RecognitionRow }>("/api/v1/performance/recognitions", { method: "POST", body }),

  engagementSurveys: () =>
    request<{ data: EngagementSurveyRow[] }>("/api/v1/performance/engagement/surveys"),

  createEngagementSurvey: (body: { title: string; description?: string; opens_on?: string; closes_on?: string }) =>
    request<{ data: EngagementSurveyRow }>("/api/v1/performance/engagement/surveys", { method: "POST", body }),

  setEngagementSurveyStatus: (id: string, body: { status: string }) =>
    request<{ data: EngagementSurveyRow }>(`/api/v1/performance/engagement/surveys/${id}/status`, { method: "POST", body }),

  submitEngagementResponse: (surveyId: string, body: { score: number; comment?: string }) =>
    request<{ data: EngagementResponseRow }>(`/api/v1/performance/engagement/surveys/${surveyId}/responses`, { method: "POST", body }),

  engagementResults: (surveyId: string) =>
    request<{ data: { responses: number; average_score: number | null } }>(
      `/api/v1/performance/engagement/surveys/${surveyId}/results`,
    ),

  employeeSkills: (employeeId: string) =>
    request<{ data: EmployeeSkillRow[] }>(`/api/v1/performance/skills${query({ employee_id: employeeId })}`),

  createEmployeeSkill: (body: { employee_id: string; skill: string; proficiency: number; assessed_on?: string; notes?: string }) =>
    request<{ data: EmployeeSkillRow }>("/api/v1/performance/skills", { method: "POST", body }),

  successionPlans: () =>
    request<{ data: SuccessionPlanRow[] }>("/api/v1/performance/succession"),

  createSuccessionPlan: (body: { position_title: string; candidate_employee_id: string; readiness?: string; notes?: string }) =>
    request<{ data: SuccessionPlanRow }>("/api/v1/performance/succession", { method: "POST", body }),

  benefitPlans: () =>
    request<{ data: BenefitPlanRow[] }>("/api/v1/payroll/benefits/plans"),

  createBenefitPlan: (body: {
    name: string;
    plan_type?: string;
    currency?: string;
    monthly_employer_cost: string;
    monthly_employee_cost?: string;
  }) => request<{ data: BenefitPlanRow }>("/api/v1/payroll/benefits/plans", { method: "POST", body }),

  benefitEnrollments: (params: { employee_id?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: BenefitEnrollmentRow[] }>(`/api/v1/payroll/benefits/enrollments${query(params)}`),

  createBenefitEnrollment: (body: { plan_id: string; employee_id: string; enrolled_on?: string }) =>
    request<{ data: BenefitEnrollmentRow }>("/api/v1/payroll/benefits/enrollments", { method: "POST", body }),

  setBenefitEnrollmentStatus: (id: string, body: { status: string }) =>
    request<{ data: BenefitEnrollmentRow }>(`/api/v1/payroll/benefits/enrollments/${id}/status`, { method: "POST", body }),

  poshCases: (params: { status?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: PoshCaseRow[] }>(`/api/v1/servicedesk/posh-cases${query(params)}`),

  createPoshCase: (body: {
    subject_employee_id?: string;
    category?: string;
    summary: string;
    received_on?: string;
    target_close_on?: string;
  }) => request<{ data: PoshCaseRow }>("/api/v1/servicedesk/posh-cases", { method: "POST", body }),

  setPoshCaseStatus: (id: string, body: { status: string; outcome?: string }) =>
    request<{ data: PoshCaseRow }>(`/api/v1/servicedesk/posh-cases/${id}/status`, { method: "POST", body }),

  documents: (params: { category?: string; search?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: DocumentRow[] }>(`/api/v1/documents${query(params)}`),

  createDocument: (body: {
    name: string;
    category?: string;
    mime_type: string;
    content_base64: string;
    change_note?: string;
    owner_employee_id?: string;
  }) => request<{ data: DocumentRow }>("/api/v1/documents", { method: "POST", body }),

  documentContent: (id: string, version: number) =>
    request<{ data: { name: string; mime_type: string; version: number; content_base64: string } }>(
      `/api/v1/documents/${id}/versions/${version}/content`,
    ),

  mySignatureRequests: () =>
    request<{ data: SignatureRequestRow[] }>("/api/v1/documents/signature-requests/mine"),

  documentVersions: (id: string) =>
    request<{ data: DocumentVersionRow[] }>(`/api/v1/documents/${id}/versions`),

  addDocumentVersion: (id: string, body: { content_base64: string; change_note?: string }) =>
    request<{ data: DocumentVersionRow }>(`/api/v1/documents/${id}/versions`, { method: "POST", body }),

  documentSignatureRequests: (id: string) =>
    request<{ data: SignatureRequestRow[] }>(`/api/v1/documents/${id}/signature-requests`),

  requestDocumentSignature: (id: string, body: { user_id: string }) =>
    request<{ data: SignatureRequestRow }>(`/api/v1/documents/${id}/signature-requests`, { method: "POST", body }),

  respondDocumentSignature: (requestId: string, body: { action: string; signature_text?: string }) =>
    request<{ data: SignatureRequestRow }>(`/api/v1/documents/signature-requests/${requestId}/respond`, { method: "POST", body }),

  travelRequests: (params: { status?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: TravelRequestRow[] }>(`/api/v1/expenses/travel${query(params)}`),

  createTravelRequest: (body: {
    purpose: string;
    destination: string;
    travel_start: string;
    travel_end: string;
    estimated_cost: string;
    currency?: string;
  }) => request<{ data: TravelRequestRow }>("/api/v1/expenses/travel", { method: "POST", body }),

  setTravelStatus: (id: string, body: { status: string; decision_note?: string; actual_cost?: string }) =>
    request<{ data: TravelRequestRow }>(`/api/v1/expenses/travel/${id}/status`, { method: "POST", body }),

  aiPolicyAsk: (body: { question: string }) =>
    request<{ data: Record<string, unknown> }>("/api/v1/ai/policy-ask", { method: "POST", body }),

  aiResumeExtract: (body: { text: string }) =>
    request<{ data: Record<string, unknown> }>("/api/v1/ai/resume-extract", { method: "POST", body }),

  aiLetter: (body: { full_name: string; subject: string; template_type?: string; details?: string }) =>
    request<{ data: Record<string, unknown> }>("/api/v1/ai/letter", { method: "POST", body }),

  aiDocumentIntelligence: (body: { document_id: string }) =>
    request<{ data: Record<string, unknown> }>("/api/v1/ai/document-intelligence", { method: "POST", body }),

  aiNlReport: (body: { question: string }) =>
    request<{ data: Record<string, unknown> }>("/api/v1/ai/nl-report", { method: "POST", body }),

  aiAnalyticsExplanation: () =>
    request<{ data: Record<string, unknown> }>("/api/v1/ai/analytics-explanation"),

  aiWorkflowSuggest: (body: { goal: string }) =>
    request<{ data: Record<string, unknown> }>("/api/v1/ai/workflow-suggest", { method: "POST", body }),

  tenantSettings: () =>
    request<{ data: Record<string, string> }>("/api/v1/organization/settings"),

  updateTenantSettings: (values: Record<string, string>) =>
    request<{ data: Record<string, string> }>("/api/v1/organization/settings", {
      method: "PUT",
      body: { values },
    }),

  tenantAnnouncements: () =>
    request<{ data: AnnouncementRow[] }>("/api/v1/organization/announcements"),

  locations: () => request<{ data: LocationRow[] }>("/api/v1/organization/locations"),

  createLocation: (body: {
    name: string;
    code: string;
    city?: string;
    country_code?: string | null;
    timezone?: string;
  }) => request<{ data: LocationRow }>("/api/v1/organization/locations", { method: "POST", body }),

  updateLocation: (
    id: string,
    body: { name?: string; city?: string; country_code?: string | null; timezone?: string; is_active?: boolean },
  ) => request<{ data: LocationRow }>(`/api/v1/organization/locations/${id}`, { method: "PATCH", body }),

  deleteLocation: (id: string) =>
    request<void>(`/api/v1/organization/locations/${id}`, { method: "DELETE" }),

  designations: () => request<{ data: DesignationRow[] }>("/api/v1/organization/designations"),

  createDesignation: (body: { name: string; level?: number | null }) =>
    request<{ data: DesignationRow }>("/api/v1/organization/designations", { method: "POST", body }),

  deleteDesignation: (id: string) =>
    request<void>(`/api/v1/organization/designations/${id}`, { method: "DELETE" }),

  globalSearch: (q: string) =>
    request<{
      data: { employees: GlobalSearchHit[]; departments: GlobalSearchHit[]; companies: GlobalSearchHit[] };
    }>(`/api/v1/organization/search${query({ q })}`),

  approvalInbox: () =>
    request<{
      data: { items: ApprovalInboxItem[]; counts: Record<string, number>; unavailable: string[] };
    }>("/api/v1/approvals/inbox"),

  projects: (status?: string) =>
    request<{ data: ProjectRow[] }>(`/api/v1/projects${query({ status: status ?? undefined, page: 1, per_page: 100 })}`),

  project: (id: string) => request<{ data: ProjectRow }>(`/api/v1/projects/${id}`),

  createProject: (body: {
    code: string;
    name: string;
    description?: string;
    owner_employee_id?: string | null;
    start_date?: string | null;
    end_date?: string | null;
    budget_amount?: string | null;
    currency?: string;
  }) => request<{ data: ProjectRow }>("/api/v1/projects", { method: "POST", body }),

  updateProject: (
    id: string,
    body: {
      name?: string;
      description?: string;
      status?: string;
      owner_employee_id?: string | null;
      start_date?: string | null;
      end_date?: string | null;
      budget_amount?: string | null;
      currency?: string;
    },
  ) => request<{ data: ProjectRow }>(`/api/v1/projects/${id}`, { method: "PATCH", body }),

  projectTasks: (projectId: string) =>
    request<{ data: TaskRow[] }>(`/api/v1/projects/${projectId}/tasks`),

  createTask: (
    projectId: string,
    body: { title: string; description?: string; assignee_employee_id?: string | null; due_date?: string | null },
  ) => request<{ data: TaskRow }>(`/api/v1/projects/${projectId}/tasks`, { method: "POST", body }),

  updateTask: (
    projectId: string,
    taskId: string,
    body: {
      title?: string;
      description?: string;
      status?: string;
      assignee_employee_id?: string | null;
      due_date?: string | null;
    },
  ) => request<{ data: TaskRow }>(`/api/v1/projects/${projectId}/tasks/${taskId}`, { method: "PATCH", body }),

  deleteTask: (projectId: string, taskId: string) =>
    request<void>(`/api/v1/projects/${projectId}/tasks/${taskId}`, { method: "DELETE" }),

  projectMembers: (projectId: string) =>
    request<{ data: ProjectMemberRow[] }>(`/api/v1/projects/${projectId}/members`),

  addProjectMember: (projectId: string, body: { employee_id: string; role?: string }) =>
    request<{ data: ProjectMemberRow }>(`/api/v1/projects/${projectId}/members`, { method: "POST", body }),

  removeProjectMember: (projectId: string, employeeId: string) =>
    request<void>(`/api/v1/projects/${projectId}/members/${employeeId}`, { method: "DELETE" }),

  projectMilestones: (projectId: string) =>
    request<{ data: MilestoneRow[] }>(`/api/v1/projects/${projectId}/milestones`),

  createMilestone: (projectId: string, body: { title: string; due_date?: string | null }) =>
    request<{ data: MilestoneRow }>(`/api/v1/projects/${projectId}/milestones`, { method: "POST", body }),

  updateMilestone: (
    projectId: string,
    milestoneId: string,
    body: { title?: string; due_date?: string | null; done?: boolean },
  ) =>
    request<{ data: MilestoneRow }>(`/api/v1/projects/${projectId}/milestones/${milestoneId}`, {
      method: "PATCH",
      body,
    }),

  registerConnectDevice: (body: {
    device_name?: string;
    public_key_jwk: Record<string, unknown>;
    fingerprint: string;
  }) => request<{ data: ConnectDeviceRow }>("/api/v1/connect/devices", { method: "POST", body }),

  myConnectDevices: () => request<{ data: ConnectDeviceRow[] }>("/api/v1/connect/devices/me"),

  revokeConnectDevice: (id: string) =>
    request<void>(`/api/v1/connect/devices/${id}`, { method: "DELETE" }),

  connectDirectory: () =>
    request<{ data: ConnectDirectoryRow[] }>("/api/v1/connect/directory"),

  connectUserDevices: (userId: string) =>
    request<{ data: ConnectDeviceRow[] }>(`/api/v1/connect/users/${userId}/devices`),

  connectConversations: () =>
    request<{ data: ConnectConversationRow[] }>("/api/v1/connect/conversations"),

  createConnectConversation: (body: {
    kind: "direct" | "group";
    other_user_id?: string;
    member_user_ids?: string[];
    name?: string | null;
  }) => request<{ data: ConnectConversationRow }>("/api/v1/connect/conversations", { method: "POST", body }),
  connectUpdateConversation: (id: string, body: { name: string }) =>
    request<{ data: ConnectConversationRow }>(`/api/v1/connect/conversations/${id}`, { method: "PATCH", body }),
  connectAddMembers: (id: string, body: { user_ids: string[] }) =>
    request<{ data: ConnectConversationRow }>(`/api/v1/connect/conversations/${id}/members`, { method: "POST", body }),
  connectSetMemberRole: (id: string, userId: string, body: { role: "owner" | "member" }) =>
    request<{ data: ConnectConversationRow }>(`/api/v1/connect/conversations/${id}/members/${userId}`, { method: "PATCH", body }),
  connectRemoveMember: (id: string, userId: string) =>
    request<{ data: { removed: boolean; conversation_deleted: boolean } }>(
      `/api/v1/connect/conversations/${id}/members/${userId}`,
      { method: "DELETE" },
    ),

  connectMessages: (conversationId: string) =>
    request<{ data: ConnectMessageRow[] }>(`/api/v1/connect/conversations/${conversationId}/messages`),

  sendConnectMessage: (
    conversationId: string,
    body: { kind: "chat" | "mail"; envelope: ConnectEnvelope },
  ) =>
    request<{ data: ConnectMessageRow }>(`/api/v1/connect/conversations/${conversationId}/messages`, {
      method: "POST",
      body,
    }),

  connectAttachments: (conversationId: string) =>
    request<{ data: ConnectAttachmentRow[] }>(`/api/v1/connect/conversations/${conversationId}/attachments`),

  sendConnectAttachment: (
    conversationId: string,
    body: { envelope: ConnectEnvelope; size_bytes: number },
  ) =>
    request<{ data: ConnectAttachmentRow }>(`/api/v1/connect/conversations/${conversationId}/attachments`, {
      method: "POST",
      body,
    }),

  connectAttachmentContent: (id: string) =>
    request<{ data: ConnectAttachmentRow }>(`/api/v1/connect/attachments/${id}/content`),

  connectMeetingStatus: () =>
    request<{ data: { available: boolean; reason: string } }>("/api/v1/connect/meeting-status"),

  putTenantSettings: (values: Record<string, string>) =>
    request<{ data: Record<string, string> }>("/api/v1/organization/settings", {
      method: "PUT",
      body: { values },
    }),

  customFieldDefinitions: () =>
    request<{ data: CustomFieldDefinitionRow[] }>("/api/v1/employees/custom-fields"),

  createCustomFieldDefinition: (body: {
    field_key: string;
    label: string;
    field_type?: string;
    options?: string[];
    sort_order?: number;
  }) => request<{ data: CustomFieldDefinitionRow }>("/api/v1/employees/custom-fields", { method: "POST", body }),

  employeeCustomValues: (id: string) =>
    request<{ data: CustomValueRow[] }>(`/api/v1/employees/${id}/custom-values`),

  putEmployeeCustomValues: (id: string, values: Record<string, string>) =>
    request<{ data: CustomValueRow[] }>(`/api/v1/employees/${id}/custom-values`, {
      method: "PUT",
      body: { values },
    }),

  aiSettings: () => request<{ data: Record<string, unknown> }>("/api/v1/ai/settings"),

  putAiSettings: (body: { enabled?: boolean; provider?: string; model?: string; monthly_quota?: number }) =>
    request<{ data: Record<string, unknown> }>("/api/v1/ai/settings", { method: "PUT", body }),

  aiDuplicates: () => request<{ data: Record<string, unknown> }>("/api/v1/ai/duplicates"),

  aiPayrollAnomalies: () =>
    request<{ data: Record<string, unknown> }>("/api/v1/ai/payroll-anomalies"),

  aiAttendanceAnomalies: () =>
    request<{ data: Record<string, unknown> }>("/api/v1/ai/attendance-anomalies"),

  aiAttrition: () => request<{ data: Record<string, unknown> }>("/api/v1/ai/attrition"),

  aiSkillsGap: (body: { employee_id: string }) =>
    request<{ data: Record<string, unknown> }>("/api/v1/ai/skills-gap", { method: "POST", body }),

  aiSurveySentiment: (body: { survey_id: string }) =>
    request<{ data: Record<string, unknown> }>("/api/v1/ai/survey-sentiment", { method: "POST", body }),

  aiCaseClassify: (body: { subject: string; description: string }) =>
    request<{ data: Record<string, unknown> }>("/api/v1/ai/case-classify", { method: "POST", body }),

  aiDocumentClassify: (body: { document_id: string }) =>
    request<{ data: Record<string, unknown> }>("/api/v1/ai/document-classify", { method: "POST", body }),

  aiInterviewQuestions: (body: { role: string; skills?: string[] }) =>
    request<{ data: Record<string, unknown> }>("/api/v1/ai/interview-questions", { method: "POST", body }),

  aiCandidateSummary: (body: { text: string }) =>
    request<{ data: Record<string, unknown> }>("/api/v1/ai/candidate-summary", { method: "POST", body }),

  publishWorkflow: (id: string) =>
    request<{ data: WorkflowRow }>(`/api/v1/workflows/${id}/publish`, { method: "POST", body: {} }),

  workflowHistory: (id: string) =>
    request<{ data: Array<Record<string, unknown>> }>(`/api/v1/workflow-instances/${id}/history`),

  exportEmployeesCsv: () =>
    request<{ data: string }>("/api/v1/employees/export.csv"),

  importEmployeesCsv: (body: { csv: string }) =>
    request<{ data: { total: number; created: number; failed: number; errors: Array<{ row: number; error: string }> } }>(
      "/api/v1/employees/import",
      { method: "POST", body },
    ),

  importSalariesCsv: (body: { csv: string }) =>
    request<{ data: { created: number; total: number; errors: Array<{ row: number; error: string }> } }>(
      "/api/v1/payroll/salaries/import",
      { method: "POST", body },
    ),

  importAttendanceCsv: (body: { csv: string }) =>
    request<{ data: { created: number; total: number; errors: Array<{ row: number; error: string }> } }>(
      "/api/v1/attendance/import",
      { method: "POST", body },
    ),

  leaveDelegations: () =>
    request<{ data: Array<{ id: string; delegate_user_id: string; starts_on: string; ends_on: string; reason: string }> }>(
      "/api/v1/leave/delegations",
    ),

  createLeaveDelegation: (body: { delegate_user_id: string; starts_on: string; ends_on: string; reason?: string }) =>
    request<{ data: Record<string, unknown> }>("/api/v1/leave/delegations", { method: "POST", body }),

  deleteLeaveDelegation: (id: string) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/leave/delegations/${id}`, { method: "DELETE" }),

  documentTemplates: () =>
    request<{ data: DocumentTemplateRow[] }>("/api/v1/documents/templates"),

  createDocumentTemplate: (body: { name: string; category?: string; body_template: string }) =>
    request<{ data: DocumentTemplateRow }>("/api/v1/documents/templates", { method: "POST", body }),

  generateFromTemplate: (id: string, body: { name: string; variables?: Record<string, unknown>; owner_employee_id?: string }) =>
    request<{ data: DocumentRow }>(`/api/v1/documents/templates/${id}/generate`, { method: "POST", body }),

  complianceCalendar: () =>
    request<{ data: Array<Record<string, unknown>> }>("/api/v1/learning/compliance/upcoming"),

  dynamicForms: () => request<{ data: DynamicFormRow[] }>("/api/v1/forms"),

  createDynamicForm: (body: { title: string; description?: string; fields: unknown }) =>
    request<{ data: DynamicFormRow }>("/api/v1/forms", { method: "POST", body }),

  submitDynamicForm: (id: string, body: { data: Record<string, unknown> }) =>
    request<{ data: FormSubmissionRow }>(`/api/v1/forms/${id}/submissions`, { method: "POST", body }),

  formSubmissions: (id: string) =>
    request<{ data: FormSubmissionRow[] }>(`/api/v1/forms/${id}/submissions`),

  reportPresets: () => request<{ data: { presets: string[] } }>("/api/v1/reports/presets"),

  executeReport: (body: { preset: string; filters?: Record<string, unknown> }) =>
    request<{ data: { preset: string; rows: ReportResultRow[] } }>("/api/v1/reports/execute", { method: "POST", body }),

  savedReports: () => request<{ data: SavedReportRow[] }>("/api/v1/reports"),

  saveReport: (body: { name: string; preset: string; filters?: Record<string, unknown> }) =>
    request<{ data: SavedReportRow }>("/api/v1/reports", { method: "POST", body }),

  executeSavedReport: (id: string) =>
    request<{ data: { preset: string; rows: ReportResultRow[] } }>(`/api/v1/reports/${id}/execute`, { method: "POST", body: {} }),

  dashboards: () => request<{ data: DashboardRow[] }>("/api/v1/dashboards"),

  createDashboard: (body: { name: string; widgets: unknown }) =>
    request<{ data: DashboardRow }>("/api/v1/dashboards", { method: "POST", body }),

  executeDashboard: (id: string) =>
    request<{ data: { widgets: Array<{ title: string; preset: string; rows: ReportResultRow[] }> } }>(
      `/api/v1/dashboards/${id}/execute`,
      { method: "POST", body: {} },
    ),

  workflows: () => request<{ data: WorkflowRow[] }>("/api/v1/workflows"),

  createWorkflow: (body: { name: string; subject_type?: string; steps: unknown }) =>
    request<{ data: WorkflowRow }>("/api/v1/workflows", { method: "POST", body }),

  startWorkflowInstance: (id: string, body: { subject_id?: string }) =>
    request<{ data: WorkflowInstanceRow }>(`/api/v1/workflows/${id}/instances`, { method: "POST", body }),

  workflowInstances: () => request<{ data: WorkflowInstanceRow[] }>("/api/v1/workflow-instances"),

  advanceWorkflowInstance: (id: string, body: { action: string }) =>
    request<{ data: WorkflowInstanceRow }>(`/api/v1/workflow-instances/${id}/advance`, { method: "POST", body }),

  notificationTemplates: () =>
    request<{ data: NotificationTemplateRow[] }>("/api/v1/notifications/templates"),

  upsertNotificationTemplate: (body: { template_key: string; title: string; body: string; is_active?: boolean }) =>
    request<{ data: NotificationTemplateRow }>("/api/v1/notifications/templates", { method: "POST", body }),

  deleteNotificationTemplate: (id: string) =>
    request<{ data: { deleted: boolean } }>(`/api/v1/notifications/templates/${id}`, { method: "DELETE" }),

  previewNotificationTemplate: (body: { title: string; body: string; variables?: Record<string, unknown> }) =>
    request<{ data: { title: string; body: string } }>("/api/v1/notifications/templates/preview", { method: "POST", body }),

  /* ========================================================================
     School Health (My Work)
     ======================================================================== */

  // Institutions
  schools: (params: { page?: number; per_page?: number; status?: string; search?: string } = {}) =>
    requestPage<Institution>(`/api/v1/schools${query({ ...params })}`),
  createSchool: (body: { name: string; code: string; address_line?: string; city?: string; state?: string; postal_code?: string; country_code?: string; phone?: string; email?: string; website?: string; configuration?: Record<string, unknown> }) =>
    request<{ data: Institution }>("/api/v1/schools", { method: "POST", body }),
  school: (id: string) => request<{ data: Institution }>(`/api/v1/schools/${id}`),
  updateSchool: (id: string, body: Partial<{ name: string; code: string; status: string; address_line: string; city: string; state: string; postal_code: string; country_code: string; phone: string; email: string; website: string; configuration: Record<string, unknown> }>) =>
    request<{ data: Institution }>(`/api/v1/schools/${id}`, { method: "PATCH", body }),
  archiveSchool: (id: string) =>
    request<{ data: Institution }>(`/api/v1/schools/${id}/archive`, { method: "POST" }),

  // Academic years
  academicYears: (params: { page?: number; per_page?: number; institution_id?: string; status?: string } = {}) =>
    requestPage<AcademicYear>(
      `/api/v1/schools/${params.institution_id ?? ""}/academic-years${query({ page: params.page, per_page: params.per_page, status: params.status })}`),
  createAcademicYear: (institutionId: string, body: { name: string; code: string; start_date: string; end_date: string; is_active?: boolean; status?: string }) =>
    request<{ data: AcademicYear }>(`/api/v1/schools/${institutionId}/academic-years`, { method: "POST", body }),
  academicYear: (id: string) => request<{ data: AcademicYear }>(`/api/v1/academic-years/${id}`),
  updateAcademicYear: (id: string, body: Partial<{ name: string; code: string; start_date: string; end_date: string; is_active: boolean; status: string }>) =>
    request<{ data: AcademicYear }>(`/api/v1/academic-years/${id}`, { method: "PATCH", body }),
  activateAcademicYear: (id: string) =>
    request<{ data: AcademicYear }>(`/api/v1/academic-years/${id}/activate`, { method: "POST" }),

  // Classes
  classes: (params: { page?: number; per_page?: number; institution_id?: string } = {}) =>
    requestPage<SchoolClass>(
      `/api/v1/schools/${params.institution_id ?? ""}/classes${query({ page: params.page, per_page: params.per_page })}`),
  createClass: (institutionId: string, body: { name: string; code: string; level?: number; is_active?: boolean }) =>
    request<{ data: SchoolClass }>(`/api/v1/schools/${institutionId}/classes`, { method: "POST", body }),
  schoolClass: (id: string) => request<{ data: SchoolClass }>(`/api/v1/classes/${id}`),
  updateClass: (id: string, body: Partial<{ name: string; code: string; level: number; is_active: boolean }>) =>
    request<{ data: SchoolClass }>(`/api/v1/classes/${id}`, { method: "PATCH", body }),

  // Sections
  sections: (params: { page?: number; per_page?: number; class_id?: string } = {}) =>
    requestPage<Section>(
      `/api/v1/classes/${params.class_id ?? ""}/sections${query({ page: params.page, per_page: params.per_page })}`),
  createSection: (classId: string, body: { name: string; code: string; is_active?: boolean }) =>
    request<{ data: Section }>(`/api/v1/classes/${classId}/sections`, { method: "POST", body }),
  updateSection: (id: string, body: Partial<{ name: string; code: string; is_active: boolean }>) =>
    request<{ data: Section }>(`/api/v1/sections/${id}`, { method: "PATCH", body }),

  // Students
  students: (params: { page?: number; per_page?: number; status?: string; institution_id?: string; class_id?: string; section_id?: string; academic_year_id?: string; gender?: string; search?: string } = {}) =>
    requestPage<Student>(`/api/v1/students${query({ ...params })}`),
  createStudent: (body: { student_id: string; first_name: string; middle_name?: string; last_name: string; date_of_birth?: string; gender?: string; admission_date?: string; institution_id?: string; class_id?: string; section_id?: string; academic_year_id?: string; guardian_primary_name?: string; guardian_primary_phone?: string; guardian_primary_email?: string; medical_alerts?: string }) =>
    request<{ data: Student }>("/api/v1/students", { method: "POST", body }),
  student: (id: string) => request<{ data: Student }>(`/api/v1/students/${id}`),
  updateStudent: (id: string, body: Partial<Student>) =>
    request<{ data: Student }>(`/api/v1/students/${id}`, { method: "PATCH", body }),
  archiveStudent: (id: string) =>
    request<{ data: Student }>(`/api/v1/students/${id}/archive`, { method: "POST" }),

  // Enrollments
  studentEnrollments: (studentId: string) =>
    request<{ data: Enrollment[] }>(`/api/v1/students/${studentId}/enrollments`),
  createEnrollment: (studentId: string, body: { academic_year_id: string; class_id?: string; section_id?: string; enrolled_from: string; enrolled_to?: string; status?: string }) =>
    request<{ data: Enrollment }>(`/api/v1/students/${studentId}/enrollments`, { method: "POST", body }),

  // Guardians
  studentGuardians: (studentId: string) =>
    request<{ data: Guardian[] }>(`/api/v1/students/${studentId}/guardians`),
  createGuardian: (studentId: string, body: { name: string; relationship: string; phone?: string; email?: string; address?: string; is_primary?: boolean; can_pick_up?: boolean }) =>
    request<{ data: Guardian }>(`/api/v1/students/${studentId}/guardians`, { method: "POST", body }),
  updateGuardian: (studentId: string, guardianId: string, body: Partial<Guardian>) =>
    request<{ data: Guardian }>(`/api/v1/students/${studentId}/guardians/${guardianId}`, { method: "PATCH", body }),

  // Student imports
  studentImports: () =>
    request<{ data: ImportJob[] }>("/api/v1/students/imports"),
  createStudentImport: (body: { file_name: string }) =>
    request<{ data: ImportJob }>("/api/v1/students/imports", { method: "POST", body }),
  studentImport: (id: string) => request<{ data: ImportJob }>(`/api/v1/students/imports/${id}`),
  studentImportErrors: (id: string) =>
    request<{ data: ImportRow[] }>(`/api/v1/students/imports/${id}/errors`),
  confirmStudentImport: (id: string) =>
    request<{ data: { import_job_id: string; inserted: number; status: string } }>(
      `/api/v1/students/imports/${id}/confirm`, { method: "POST" }),
  submitStudentImportRows: (id: string, rows: Array<Record<string, unknown>>) =>
    request<{ data: { import_job_id: string; total_rows: number; valid_rows: number; error_rows: number } }>(
      `/api/v1/students/imports/${id}/rows`, { method: "POST", body: { rows } }),
  previewStudentImport: (id: string) =>
    request<{ data: ImportRow[] }>(`/api/v1/students/imports/${id}/preview`),
  validateStudentImport: (id: string) =>
    request<{ data: { import_job_id: string; total_rows: number; valid_rows: number; error_rows: number } }>(
      `/api/v1/students/imports/${id}/validate`, { method: "POST" }),
  retryStudentImport: (id: string) =>
    request<{ data: { import_job_id: string; inserted: number; status: string } }>(
      `/api/v1/students/imports/${id}/retry`, { method: "POST" }),

  // Health camps
  healthCamps: (params: { page?: number; per_page?: number; status?: string; institution_id?: string } = {}) =>
    requestPage<HealthCamp>(`/api/v1/health/camps${query(params)}`),
  createHealthCamp: (body: { institution_id: string; name: string; code: string; camp_date: string; start_time?: string; end_time?: string; location?: string; academic_year_id?: string; class_id?: string; section_id?: string }) =>
    request<{ data: HealthCamp }>("/api/v1/health/camps", { method: "POST", body }),
  healthCamp: (id: string) => request<{ data: HealthCamp }>(`/api/v1/health/camps/${id}`),
  updateHealthCamp: (id: string, body: Partial<HealthCamp>) =>
    request<{ data: HealthCamp }>(`/api/v1/health/camps/${id}`, { method: "PATCH", body }),
  addCampStudents: (campId: string, body: { student_ids: string[] }) =>
    request<{ data: { added: number } }>(`/api/v1/health/camps/${campId}/students`, { method: "POST", body }),
  completeHealthCamp: (id: string) =>
    request<{ data: HealthCamp }>(`/api/v1/health/camps/${id}/complete`, { method: "POST" }),

  // Health assessments
  healthAssessments: (params: { page?: number; per_page?: number; status?: string; student_id_ref?: string; institution_id?: string; academic_year_id?: string; from?: string; to?: string } = {}) =>
    requestPage<HealthAssessment>(`/api/v1/health/assessments${query(params)}`),
  createHealthAssessment: (body: { student_id_ref: string; template_id: string; template_version: number; assessment_date?: string; assessor_name: string; results?: Record<string, unknown>; observations?: string; referral?: string; follow_up_required?: boolean; follow_up_date?: string }) =>
    request<{ data: HealthAssessment }>("/api/v1/health/assessments", { method: "POST", body }),
  healthAssessment: (id: string) => request<{ data: HealthAssessment }>(`/api/v1/health/assessments/${id}`),
  updateHealthAssessment: (id: string, body: Partial<HealthAssessment>) =>
    request<{ data: HealthAssessment }>(`/api/v1/health/assessments/${id}`, { method: "PATCH", body }),
  publishHealthAssessment: (id: string) =>
    request<{ data: HealthAssessment }>(`/api/v1/health/assessments/${id}/publish`, { method: "POST" }),

  // Student assessments / health records
  studentAssessments: (studentId: string) =>
    request<{ data: HealthAssessment[] }>(`/api/v1/health/students/${studentId}/assessments`),
  studentHealthRecord: (studentId: string) =>
    request<{ data: StudentHealthRecord }>(`/api/v1/health/students/${studentId}/health-records`),
  assessmentTypes: () =>
    request<{ data: AssessmentType[] }>("/api/v1/health/assessment-types"),
  createAssessmentType: (body: { name: string; code: string; description?: string }) =>
    request<{ data: AssessmentType }>("/api/v1/health/assessment-types", { method: "POST", body }),
  assessmentTemplates: (assessmentTypeId?: string) =>
    request<{ data: AssessmentTemplate[] }>(`/api/v1/health/assessment-templates${assessmentTypeId ? `?assessment_type_id=${assessmentTypeId}` : ""}`),
  createAssessmentTemplate: (body: { assessment_type_id: string; name: string; version?: number; fields_schema?: unknown }) =>
    request<{ data: AssessmentTemplate }>("/api/v1/health/assessment-templates", { method: "POST", body }),
  updateAssessmentTemplate: (id: string, body: Partial<{ name: string; fields_schema: unknown; is_active: boolean }>) =>
    request<{ data: AssessmentTemplate }>(`/api/v1/health/assessment-templates/${id}`, { method: "PATCH", body }),

  // OP cases
  opCases: (params: { page?: number; per_page?: number; status?: string; institution_id?: string; complaint_id?: string; from?: string; to?: string; search?: string } = {}) =>
    requestPage<OPCase>(`/api/v1/health/op-cases${query(params)}`),
  createOPCase: (body: { case_number: string; student_id_ref: string; institution_id?: string; visit_date?: string; visit_time?: string; priority?: string; complaint_id?: string; symptoms?: string; observations?: string }) =>
    request<{ data: OPCase }>("/api/v1/health/op-cases", { method: "POST", body }),
  opCase: (id: string) => request<{ data: OPCase }>(`/api/v1/health/op-cases/${id}`),
  updateOPCase: (id: string, body: Partial<OPCase>) =>
    request<{ data: OPCase }>(`/api/v1/health/op-cases/${id}`, { method: "PATCH", body }),
  closeOPCase: (id: string) =>
    request<{ data: OPCase }>(`/api/v1/health/op-cases/${id}/close`, { method: "POST" }),

  // Complaints
  complaints: (params: { page?: number; per_page?: number; search?: string } = {}) =>
    requestPage<ComplaintCategory>(`/api/v1/health/complaints${query(params)}`),
  createComplaint: (body: { name: string; code: string; description?: string; sort_order?: number }) =>
    request<{ data: ComplaintCategory }>("/api/v1/health/complaints", { method: "POST", body }),
  updateComplaint: (id: string, body: Partial<ComplaintCategory>) =>
    request<{ data: ComplaintCategory }>(`/api/v1/health/complaints/${id}`, { method: "PATCH", body }),

  // Followups
  healthFollowups: () => request<{ data: HealthFollowup[] }>("/api/v1/health/followups"),
  createHealthFollowup: (body: { student_id_ref: string; op_case_id?: string; assessment_id?: string; follow_up_date: string; notes?: string }) =>
    request<{ data: HealthFollowup }>("/api/v1/health/followups", { method: "POST", body }),

  // Medicines
  medicines: (params: { page?: number; per_page?: number; search?: string } = {}) =>
    requestPage<Medicine>(`/api/v1/pharmacy/medicines${query(params)}`),
  createMedicine: (body: { name: string; category_id?: string; generic_name?: string; brand_name?: string; strength?: string; dosage_form?: string; manufacturer?: string; supplier?: string; min_stock_threshold?: number }) =>
    request<{ data: Medicine }>("/api/v1/pharmacy/medicines", { method: "POST", body }),
  medicine: (id: string) => request<{ data: Medicine }>(`/api/v1/pharmacy/medicines/${id}`),
  updateMedicine: (id: string, body: Partial<Medicine>) =>
    request<{ data: Medicine }>(`/api/v1/pharmacy/medicines/${id}`, { method: "PATCH", body }),
  medicineCategories: () => request<{ data: MedicineCategory[] }>("/api/v1/pharmacy/medicines/categories"),
  createMedicineCategory: (body: { name: string; code: string; description?: string }) =>
    request<{ data: MedicineCategory }>("/api/v1/pharmacy/medicines/categories", { method: "POST", body }),
  medicineBatches: (medicineId: string, params: { page?: number; per_page?: number } = {}) =>
    requestPage<MedicineBatch>(`/api/v1/pharmacy/medicines/${medicineId}/batches${query(params)}`),
  medicineBatchesBulk: (medicineIds: string[]) =>
    request<{ data: MedicineBatch[] }>(
      `/api/v1/pharmacy/medicine-batches?medicine_ids=${medicineIds.map(encodeURIComponent).join(",")}`,
    ),
  createMedicineBatch: (medicineId: string, body: { batch_number: string; manufacturer?: string; supplier?: string; purchase_price?: string; quantity: number; received_date: string; expiry_date: string; location_id?: string }) =>
    request<{ data: MedicineBatch }>(`/api/v1/pharmacy/medicines/${medicineId}/batches`, { method: "POST", body }),

  // Inventory locations
  inventoryLocations: () => request<{ data: InventoryLocation[] }>("/api/v1/pharmacy/inventory-locations"),
  createInventoryLocation: (body: { name: string; code: string; institution_id?: string; description?: string }) =>
    request<{ data: InventoryLocation }>("/api/v1/pharmacy/inventory-locations", { method: "POST", body }),

  // Stock
  stockBalances: (params: { page?: number; per_page?: number; medicine_id?: string; location_id?: string } = {}) =>
    requestPage<StockBalance>(`/api/v1/pharmacy/stock${query(params)}`),
  stockTransactions: (params: { page?: number; per_page?: number; medicine_id?: string } = {}) =>
    requestPage<StockTransaction>(`/api/v1/pharmacy/stock/transactions${query(params)}`),
  receiveStock: (body: { medicine_id: string; batch_id?: string; location_id?: string; quantity: number; unit_price?: string; invoice_ref?: string; notes?: string; idempotency_key?: string }) =>
    request<{ data: StockReceipt }>("/api/v1/pharmacy/stock/receipts", { method: "POST", body }),
  issueStock: (body: { medicine_id: string; batch_id?: string; location_id?: string; quantity: number; issued_to_student_id?: string; op_case_id?: string; notes?: string; idempotency_key?: string }) =>
    request<{ data: StockIssue }>("/api/v1/pharmacy/stock/issues", { method: "POST", body }),
  adjustStock: (body: { medicine_id: string; batch_id?: string; location_id?: string; quantity_delta: number; reason: string; notes?: string; idempotency_key?: string }) =>
    request<{ data: StockAdjustment }>("/api/v1/pharmacy/stock/adjustments", { method: "POST", body }),

  // Alerts
  lowStock: () => request<{ data: { low_stock: Array<Record<string, unknown>> } }>("/api/v1/pharmacy/stock/low-stock"),
  expiryAlerts: () => request<{ data: { expiring: Array<Record<string, unknown>> } }>("/api/v1/pharmacy/stock/expiry"),

  // Reports
  schoolDashboard: () => request<{ data: DashboardAggregate }>("/api/v1/reports/dashboard"),
  reportInstitutionTypes: (params: { from?: string; to?: string; institution_id?: string; academic_year_id?: string; class_id?: string; status?: string } = {}) =>
    request<{ data: Array<Record<string, unknown>> }>(`/api/v1/reports/institution-types${query(params)}`),
  reportHealthRoom: (params: { from?: string; to?: string } = {}) =>
    request<{ data: Array<Record<string, unknown>> }>(`/api/v1/reports/health-room${query(params)}`),
  reportHealthCamps: (params: { from?: string; to?: string; institution_id?: string; academic_year_id?: string; class_id?: string; status?: string } = {}) =>
    request<{ data: Array<Record<string, unknown>> }>(`/api/v1/reports/health-camps${query(params)}`),
  reportMedicines: (params: { from?: string; to?: string } = {}) =>
    request<{ data: Array<Record<string, unknown>> }>(`/api/v1/reports/medicines${query(params)}`),
  reportExports: () => request<{ data: ExportJob[] }>("/api/v1/reports/exports"),
  createReportExport: (body: { report_type: string; format?: string }) =>
    request<{ data: ExportJob }>("/api/v1/reports/exports", { method: "POST", body }),
  reportExport: (id: string) => request<{ data: ExportJob }>(`/api/v1/reports/exports/${id}`),
};

export type { AuditEntry };

